import { getContext } from "@microsoft/power-apps/app";
import type { IOperationResult } from "@microsoft/power-apps/data";
import { readAllPages } from "./paging";

import { Ds_applicationresourcesService } from "@/generated/services/Ds_applicationresourcesService";
import { Ds_applicationsService } from "@/generated/services/Ds_applicationsService";
import { Ds_categoriesService } from "@/generated/services/Ds_categoriesService";
import { Ds_decisionoptionsService } from "@/generated/services/Ds_decisionoptionsService";
import { Ds_decisionsService } from "@/generated/services/Ds_decisionsService";
import { Ds_mentionsService } from "@/generated/services/Ds_mentionsService";
import { Ds_messagesService } from "@/generated/services/Ds_messagesService";
import { Ds_delegationhistoriesService } from "@/generated/services/Ds_delegationhistoriesService";
import { Ds_participantsService } from "@/generated/services/Ds_participantsService";
import { EnvironmentvariabledefinitionsService } from "@/generated/services/EnvironmentvariabledefinitionsService";
import { EnvironmentvariablevaluesService } from "@/generated/services/EnvironmentvariablevaluesService";
import type { EnvironmentvariablevaluesBase } from "@/generated/models/EnvironmentvariablevaluesModel";
import { Application_GenerateAiDecisionService } from "@/services/application-generate-ai-decision-service";
import { SystemusersService } from "@/generated/services/SystemusersService";
import {
  APP_BASE_URL_ENV_VAR_NAME,
  buildAppBaseUrl,
  evaluateAppBaseUrlStatus,
  normalizeAppBaseUrl,
  type AppBaseUrlStatus,
} from "@/lib/app-base-url";
import {
  buildAiDecisionBasis,
  buildPromptInputs,
  buildRegulationCheckInputs,
  computeInputFingerprint,
  parseAiFlowResult,
  selectSimilarCases,
  SIMILAR_CASE_LIMIT,
  toRegulationCheckView,
  type RegulationCheckView,
} from "@/lib/ai-decision-input";
import { createAiDecision, listAiDecisions } from "./ai-decisions-service";
import { isPermissionDeniedError } from "@/lib/operation-error";
import {
  DEFAULT_DECISION_OPTIONS,
  getMissingInitialRows,
} from "@/lib/initial-data";
import {
  ApplicationStage,
  MessageKind,
  ParticipantRole,
  type AiDecisionRecord,
  type Application,
  type ApplicationStageValue,
  type ApplicationResource,
  type Category,
  type Decision,
  type DecisionOption,
  type DelegationHistory,
  type DelegationHistoryFetch,
  type Message,
  type Mention,
  type Participant,
  type SystemUser,
} from "@/types/decisionflow";

type CreateApplication = Partial<Application> & Pick<Application, "ds_name">;
type CreateCategory = Partial<Category> & Pick<Category, "ds_name">;
type CreateDecisionOption = Partial<DecisionOption> &
  Pick<DecisionOption, "ds_name">;

export type DelegationRequestOutcome = {
  status: "processed" | "rejected" | "pending";
  message: string;
};

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * 判断者＝`ds_Decider` を持つ人。本人に直接付けた場合と、ロール付きのチーム（種類は問わない）
 * 経由の両方を数える。特定のチーム名（旧 `DecisionFlow-Deciders`）には依存しない。
 * 入れ子の any は 2026-12-21 に DevTest の Web API で通ることを確認した。
 */
export const HAS_DECIDER_ROLE =
  "(systemuserroles_association/any(r: r/name eq 'ds_Decider') or " +
  "teammembership_association/any(t: t/teamroles_association/any(r: r/name eq 'ds_Decider')))";
type CreateMessage = Partial<Message> & Pick<Message, "ds_name">;
type CreateMention = Partial<Mention> & Pick<Mention, "ds_name"> & {
  groupId: string | undefined;
};
type CreateResource = Partial<ApplicationResource> &
  Pick<ApplicationResource, "ds_name">;
type CreateDecision = Partial<Decision> &
  Pick<Decision, "ds_name"> & {
    nextApplicationStage?: ApplicationStageValue;
  };
type CreateParticipant = Partial<Participant> & Pick<Participant, "ds_name">;
type DeleteParticipantInput = {
  participantId: string;
  applicationId: string;
  userId: string;
};

function requireData<T>(result: IOperationResult<T>, operation: string): T {
  if (!result.success) {
    throw result.error ?? new Error(`${operation} failed`);
  }
  return result.data;
}

function bind(entitySetName: string, id?: string) {
  return id ? `/${entitySetName}(${id})` : undefined;
}

function stripUndefined<T extends Record<string, unknown>>(record: T) {
  return Object.fromEntries(
    Object.entries(record).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}

export const DataverseService = {
  async getData() {
    const [categoriesInitial, decisionOptionsInitial] = await Promise.all([
      this.getCategories(),
      this.getDecisionOptions(),
    ]);
    const { categories, decisionOptions } = await this.ensureInitialData({
      categories: categoriesInitial,
      decisionOptions: decisionOptionsInitial,
    });

    const [
      applications,
      messages,
      mentions,
      participants,
      decisions,
      resources,
      users,
      deciders,
      delegationHistories,
      aiDecisions,
    ] = await Promise.all([
      this.getApplications(),
      this.getMessages(),
      this.getMentions(),
      this.getParticipants(),
      this.getDecisions(),
      this.getResources(),
      this.getSystemUsers(),
      this.getDeciders(),
      this.getDelegationHistories(),
      listAiDecisions(),
    ]);

    const approvalGroups = await (await import("./approval-groups-service")).listGroups();
    return {
      approvalGroups,
      applications,
      categories,
      decisionOptions,
      messages,
      mentions,
      participants,
      decisions,
      resources,
      users,
      deciders,
      delegationHistories,
      aiDecisions,
    };
  },

  /**
   * 担当変更履歴。**この取得は例外を投げない。**
   *
   * `ds_Applicant` はこのテーブルに NO_ACCESS なので、申請者の画面では 403 が返るのが正常。
   * ここで throw すると `decisionflow/data` 全体が落ち、G10 の読込失敗画面へ切り替わって
   * 申請者はアプリを一切使えなくなる。権限なしと本当の失敗を分けて返す。
   */
  async getDelegationHistories(): Promise<DelegationHistoryFetch> {
    try {
      const result = await readAllPages((options) => Ds_delegationhistoriesService.getAll(options), {
        orderBy: ["ds_processedat desc", "createdon desc"],
      });
      if (result.success) {
        return {
          status: "ok",
          histories: result.data as DelegationHistory[],
        };
      }
      return isPermissionDeniedError(result.error)
        ? { status: "denied" }
        : { status: "failed" };
    } catch (error) {
      return isPermissionDeniedError(error)
        ? { status: "denied" }
        : { status: "failed" };
    }
  },

  async ensureInitialData(input: {
    categories: Category[];
    decisionOptions: DecisionOption[];
  }) {
    // カテゴリは承認グループごと（2026-12-18）。グループを作るとプラグインが標準の5件を
    // 同じ処理で入れるので、アプリはカテゴリを作らない。判断選択肢は全体共通のまま。
    const decisionOptionsToCreate = getMissingInitialRows(
      input.decisionOptions,
      DEFAULT_DECISION_OPTIONS,
    );
    let nextDecisionOptions = input.decisionOptions;
    let isAdminCached: boolean | undefined;
    const checkIsAdmin = async () => {
      if (isAdminCached === undefined) {
        isAdminCached = await this.isCurrentUserAdmin();
      }
      return isAdminCached;
    };

    // マスタを書けるのは ds_Admin だけ。ソリューションを取り込んだ直後の環境では、
    // 管理者が最初にアプリを開いたときに判断選択肢がそろう。ほかの人は何もしない。
    if (decisionOptionsToCreate.length > 0 && (await checkIsAdmin())) {
      await Promise.all(
        decisionOptionsToCreate.map((option) => this.createDecisionOption(option)),
      );
      nextDecisionOptions = await this.getDecisionOptions();
    }

    // 実行中の Power Apps URL が取得でき、環境変数 ds_DecisionFlowAppBaseUrl が未設定なら
    // 初回のみ自動登録を試みる（ds_Admin だけで環境変数への書込権限が無い場合は静かに継続する）。
    const expectedAppUrl = await this.getCurrentAppBaseUrl();
    if (expectedAppUrl) {
      const urlStatus = await this.getAppBaseUrlStatus();
      if (urlStatus.state === "missing" && (await checkIsAdmin())) {
        try {
          await this.upsertAppBaseUrl(expectedAppUrl);
        } catch (error) {
          console.warn(
            "[DecisionFlow] ds_DecisionFlowAppBaseUrl auto-registration skipped",
            error,
          );
        }
      }
    }

    return { ...input, decisionOptions: nextDecisionOptions };
  },

  async getApplications(): Promise<Application[]> {
    return requireData(
      await readAllPages((options) => Ds_applicationsService.getAll(options), { orderBy: ["createdon desc"] }),
      "getApplications",
    ) as Application[];
  },

  async getCategories(): Promise<Category[]> {
    return requireData(
      await readAllPages((options) => Ds_categoriesService.getAll(options), {
        orderBy: ["ds_sortorder asc", "ds_name asc"],
      }),
      "getCategories",
    ) as Category[];
  },

  async getDecisionOptions(): Promise<DecisionOption[]> {
    return requireData(
      await readAllPages((options) => Ds_decisionoptionsService.getAll(options), {
        orderBy: ["ds_sortorder asc", "ds_name asc"],
      }),
      "getDecisionOptions",
    ) as DecisionOption[];
  },

  async getMessages(applicationId?: string): Promise<Message[]> {
    const filter = applicationId
      ? `_ds_applicationid_value eq ${applicationId}`
      : undefined;
    return requireData(
      await readAllPages((options) => Ds_messagesService.getAll(options), { filter, orderBy: ["createdon desc"] }),
      "getMessages",
    ) as Message[];
  },

  async getMentions(): Promise<Mention[]> {
    return requireData(
      await readAllPages((options) => Ds_mentionsService.getAll(options), { orderBy: ["createdon desc"] }),
      "getMentions",
    ) as Mention[];
  },

  async getParticipants(applicationId?: string): Promise<Participant[]> {
    const filter = applicationId
      ? `_ds_applicationid_value eq ${applicationId}`
      : undefined;
    return requireData(
      await readAllPages((options) => Ds_participantsService.getAll(options), {
        filter,
        orderBy: ["createdon desc"],
      }),
      "getParticipants",
    ) as Participant[];
  },

  async getDecisions(applicationId?: string): Promise<Decision[]> {
    const filter = applicationId
      ? `_ds_applicationid_value eq ${applicationId}`
      : undefined;
    return requireData(
      await readAllPages((options) => Ds_decisionsService.getAll(options), {
        filter,
        orderBy: ["ds_decidedat desc", "createdon desc"],
      }),
      "getDecisions",
    ) as Decision[];
  },

  async getResources(applicationId?: string): Promise<ApplicationResource[]> {
    const filter = applicationId
      ? `_ds_applicationid_value eq ${applicationId}`
      : undefined;
    return requireData(
      await readAllPages((options) => Ds_applicationresourcesService.getAll(options), {
        filter,
        orderBy: ["createdon desc"],
      }),
      "getResources",
    ) as ApplicationResource[];
  },

  async getSystemUsers(): Promise<SystemUser[]> {
    return requireData(
      await readAllPages((options) => SystemusersService.getAll(options), {
        select: [
          "systemuserid",
          "fullname",
          "internalemailaddress",
          "azureactivedirectoryobjectid",
        ],
        filter: "isdisabled eq false",
        orderBy: ["fullname asc"],
      }),
      "getSystemUsers",
    ) as SystemUser[];
  },

  async getDeciders(): Promise<SystemUser[]> {
    return requireData(
      await readAllPages((options) => SystemusersService.getAll(options), {
        select: [
          "systemuserid",
          "fullname",
          "internalemailaddress",
          "azureactivedirectoryobjectid",
        ],
        filter: `isdisabled eq false and ${HAS_DECIDER_ROLE}`,
        orderBy: ["fullname asc"],
      }),
      "getDeciders",
    ) as SystemUser[];
  },

  async getCurrentAppBaseUrl(): Promise<string | null> {
    try {
      const context = await getContext();
      return buildAppBaseUrl(context?.app?.environmentId, context?.app?.appId);
    } catch {
      return null;
    }
  },

  async getAppBaseUrlStatus(): Promise<AppBaseUrlStatus> {
    const expectedUrl = await this.getCurrentAppBaseUrl();
    try {
      const definitions = requireData(
        await EnvironmentvariabledefinitionsService.getAll({
          select: ["environmentvariabledefinitionid", "schemaname", "defaultvalue"],
          filter: `schemaname eq '${APP_BASE_URL_ENV_VAR_NAME}'`,
          top: 1,
        }),
        "getAppBaseUrlDefinition",
      );
      const definition = definitions[0];
      if (!definition) {
        return evaluateAppBaseUrlStatus({
          definitionId: null,
          expectedUrl,
        });
      }
      const values = requireData(
        await EnvironmentvariablevaluesService.getAll({
          select: ["environmentvariablevalueid", "value"],
          filter: `_environmentvariabledefinitionid_value eq ${definition.environmentvariabledefinitionid}`,
          top: 1,
        }),
        "getAppBaseUrlValue",
      );
      const currentValue = values[0];
      return evaluateAppBaseUrlStatus({
        definitionId: definition.environmentvariabledefinitionid,
        valueId: currentValue?.environmentvariablevalueid,
        value: currentValue?.value,
        defaultValue: definition.defaultvalue,
        expectedUrl,
      });
    } catch (error) {
      return {
        state: "error",
        message:
          error instanceof Error
            ? error.message
            : String(error ?? "取得に失敗しました"),
        expectedUrl,
      };
    }
  },

  async upsertAppBaseUrl(url?: string): Promise<AppBaseUrlStatus> {
    const targetUrl =
      normalizeAppBaseUrl(url) ?? (await this.getCurrentAppBaseUrl());
    if (!targetUrl) {
      throw new Error("現在実行中のアプリ URL を取得できませんでした。");
    }
    const status = await this.getAppBaseUrlStatus();
    if (status.state === "definition-missing") {
      throw new Error(
        `環境変数定義 ${APP_BASE_URL_ENV_VAR_NAME} が見つかりません。`,
      );
    }
    if (status.state === "error") {
      throw new Error(status.message);
    }
    if (status.valueId) {
      requireData(
        await EnvironmentvariablevaluesService.update(status.valueId, {
          value: targetUrl,
        }),
        "updateAppBaseUrl",
      );
    } else {
      requireData(
        await EnvironmentvariablevaluesService.create({
          "EnvironmentVariableDefinitionId@odata.bind": bind(
            "environmentvariabledefinitions",
            status.definitionId,
          )!,
          schemaname: APP_BASE_URL_ENV_VAR_NAME,
          value: targetUrl,
        } as Omit<EnvironmentvariablevaluesBase, "environmentvariablevalueid">),
        "createAppBaseUrl",
      );
    }
    return this.getAppBaseUrlStatus();
  },

  async getCurrentSystemUserId(): Promise<string | null> {
    try {
      const context = await getContext();
      const entraObjectId = context.user?.objectId;
      if (!entraObjectId) return null;
      const users = requireData(
        await SystemusersService.getAll({
          select: ["systemuserid"],
          filter: `azureactivedirectoryobjectid eq '${entraObjectId}'`,
          top: 1,
        }),
        "getCurrentSystemUserId",
      ) as SystemUser[];
      return users[0]?.systemuserid?.toLowerCase() ?? null;
    } catch (error) {
      console.warn("[DecisionFlow] current user resolution failed", error);
      return null;
    }
  },

  async isCurrentUserAdmin(): Promise<boolean> {
    try {
      const userId = await this.getCurrentSystemUserId();
      if (!userId) return false;
      const matched = requireData(
        await SystemusersService.getAll({
          select: ["systemuserid"],
          filter: `systemuserid eq ${userId} and systemuserroles_association/any(r: r/name eq 'ds_Admin')`,
          top: 1,
        }),
        "isCurrentUserAdmin",
      ) as SystemUser[];
      return matched.length > 0;
    } catch (error) {
      console.warn("[DecisionFlow] admin role check failed", error);
      return false;
    }
  },

  async isCurrentUserDecider(): Promise<boolean> {
    try {
      const userId = await this.getCurrentSystemUserId();
      if (!userId) return false;
      const matched = requireData(
        await SystemusersService.getAll({
          select: ["systemuserid"],
          filter: `systemuserid eq ${userId} and ${HAS_DECIDER_ROLE}`,
          top: 1,
        }),
        "isCurrentUserDecider",
      ) as SystemUser[];
      return matched.length > 0;
    } catch (error) {
      console.warn("[DecisionFlow] decider role check failed", error);
      return false;
    }
  },

  /**
   * `ds_Applicant` を持っているか。
   *
   * 関連資料の作成・削除は `ds_Applicant` と `ds_Admin` だけが持つ（`ds_Decider` は
   * Read と AppendTo しか無い）。**「判断者ではない」で代用しない。** 判断者と申請者を
   * 両方持つ利用者を取りこぼす。
   */
  async isCurrentUserApplicant(): Promise<boolean> {
    try {
      const userId = await this.getCurrentSystemUserId();
      if (!userId) return false;
      const matched = requireData(
        await SystemusersService.getAll({
          select: ["systemuserid"],
          filter: `systemuserid eq ${userId} and systemuserroles_association/any(r: r/name eq 'ds_Applicant')`,
          top: 1,
        }),
        "isCurrentUserApplicant",
      ) as SystemUser[];
      return matched.length > 0;
    } catch (error) {
      console.warn("[DecisionFlow] applicant role check failed", error);
      return false;
    }
  },

  // UI hint only. Dataverse evaluates the actual caller again on every write.
  async canCreateApplication(userId: string): Promise<boolean> {
    const create = "roleprivileges_association/any(p:p/name eq 'prvCreateds_application')";
    const direct = `systemuserroles_association/any(r:r/${create})`;
    const team = `teammembership_association/any(t:t/teamroles_association/any(r:r/${create}))`;
    const rows = requireData(await SystemusersService.getAll({
      select: ["systemuserid"],
      filter: `systemuserid eq ${userId} and (${direct} or ${team})`,
      top: 1,
    }), "canCreateApplication") as SystemUser[];
    return rows.some(row => row.systemuserid.toLowerCase() === userId.toLowerCase());
  },

  async createApplication(application: CreateApplication) {
    const created = requireData(
      await Ds_applicationsService.create(
        stripUndefined({
          "ds_approvalgroupid@odata.bind": bind("ds_approvalgroups", application._ds_approvalgroupid_value),
          ds_name: application.ds_name,
          ds_body: application.ds_body,
          ds_stage: application.ds_stage ?? ApplicationStage.Draft,
          ds_duedate: application.ds_duedate,
          ds_submittedat: application.ds_submittedat,
          "ds_categoryid@odata.bind": bind(
            "ds_categories",
            application._ds_categoryid_value,
          ),
          "ds_deciderid@odata.bind": bind(
            "systemusers",
            application._ds_deciderid_value,
          ),
        }) as Parameters<typeof Ds_applicationsService.create>[0],
      ),
      "createApplication",
    ) as Application;

    if (application._ds_approvalgroupid_value) return created;
    const currentUserId = await this.getCurrentSystemUserId();
    const participantsToCreate: CreateParticipant[] = [];
    if (currentUserId) {
      participantsToCreate.push({
        ds_name: `${created.ds_name} - 申請者`,
        ds_role: ParticipantRole.Applicant,
        _ds_applicationid_value: created.ds_applicationid,
        _ds_userid_value: currentUserId,
        _ds_addedbyid_value: currentUserId,
      });
    }
    if (
      application._ds_deciderid_value &&
      application._ds_deciderid_value.toLowerCase() !== currentUserId
    ) {
      participantsToCreate.push({
        ds_name: `${created.ds_name} - 判断者`,
        ds_role: ParticipantRole.Decider,
        _ds_applicationid_value: created.ds_applicationid,
        _ds_userid_value: application._ds_deciderid_value,
        _ds_addedbyid_value: currentUserId ?? undefined,
      });
    }

    await Promise.allSettled(
      participantsToCreate.map((participant) =>
        this.createParticipant(participant),
      ),
    );
    return created;
  },

  async deleteCategory(categoryId: string) {
    await Ds_categoriesService.delete(categoryId);
  },

  async deleteDecisionOption(optionId: string) {
    await Ds_decisionoptionsService.delete(optionId);
  },

  async createCategory(category: CreateCategory) {
    return requireData(
      await Ds_categoriesService.create(
        stripUndefined({
          "ds_approvalgroupid@odata.bind": bind("ds_approvalgroups", category._ds_approvalgroupid_value),
          ds_name: category.ds_name,
          ds_description: category.ds_description,
          ds_template: category.ds_template,
          ds_regulationtext: category.ds_regulationtext,
          ds_sortorder: category.ds_sortorder,
        }) as Parameters<typeof Ds_categoriesService.create>[0],
      ),
      "createCategory",
    ) as Category;
  },

  async updateCategory(payload: Partial<Category> & { id: string }) {
    const { id, ...changes } = payload;
    return requireData(
      await Ds_categoriesService.update(
        id,
        stripUndefined({
          ds_name: changes.ds_name,
          ds_description: changes.ds_description,
          ds_template: changes.ds_template,
          ds_regulationtext: changes.ds_regulationtext,
          ds_sortorder: changes.ds_sortorder,
        }) as Parameters<typeof Ds_categoriesService.update>[1],
      ),
      "updateCategory",
    ) as Category;
  },

  async createDecisionOption(option: CreateDecisionOption) {
    return requireData(
      await Ds_decisionoptionsService.create(
        stripUndefined({
          ds_name: option.ds_name,
          ds_description: option.ds_description,
          ds_sortorder: option.ds_sortorder,
        }) as Parameters<typeof Ds_decisionoptionsService.create>[0],
      ),
      "createDecisionOption",
    ) as DecisionOption;
  },

  async updateDecisionOption(
    payload: Partial<DecisionOption> & { id: string },
  ) {
    const { id, ...changes } = payload;
    return requireData(
      await Ds_decisionoptionsService.update(
        id,
        stripUndefined({
          ds_name: changes.ds_name,
          ds_description: changes.ds_description,
          ds_sortorder: changes.ds_sortorder,
        }) as Parameters<typeof Ds_decisionoptionsService.update>[1],
      ),
      "updateDecisionOption",
    ) as DecisionOption;
  },

  async updateApplication(payload: Partial<Application> & { id: string }) {
    const { id, ...changes } = payload;
    return requireData(
      await Ds_applicationsService.update(
        id,
        stripUndefined({
          ds_name: changes.ds_name,
          "ds_approvalgroupid@odata.bind": bind("ds_approvalgroups", changes._ds_approvalgroupid_value),
          ds_body: changes.ds_body,
          ds_stage: changes.ds_stage,
          ds_duedate: changes.ds_duedate,
          ds_submittedat: changes.ds_submittedat,
          // AI columns are never written from the app (2026-12-16): grouped applications keep
          // AI results in ds_aidecision for the group only, legacy ones keep what they have.
          "ds_categoryid@odata.bind": bind(
            "ds_categories",
            changes._ds_categoryid_value,
          ),
          "ds_deciderid@odata.bind": bind(
            "systemusers",
            changes._ds_deciderid_value,
          ),
        }) as Parameters<typeof Ds_applicationsService.update>[1],
      ),
      "updateApplication",
    ) as Application;
  },

  async requestApplicationDelegation({
    applicationId,
    requestedDeciderId,
  }: {
    applicationId: string;
    applicationName?: string;
    requestedDeciderId: string;
  }): Promise<DelegationRequestOutcome> {
    await this.updateApplication({
      id: applicationId,
      _ds_deciderid_value: requestedDeciderId,
    });
    return { status: "processed", message: "判断者を変更しました。" };
  },

  async saveDraft(
    payload: CreateApplication & { id?: string },
  ): Promise<Application> {
    const draftPayload = {
      ...payload,
      ds_stage: ApplicationStage.Draft,
      ds_submittedat: null,
    };
    if (payload.id) {
      return this.updateApplication({ id: payload.id, ...draftPayload });
    }
    return this.createApplication(draftPayload);
  },

  async confirmFinalSubmit(applicationId: string) {
    return this.updateApplication({
      id: applicationId,
      ds_stage: ApplicationStage.Submitted,
      ds_submittedat: new Date().toISOString(),
    });
  },

  async deleteApplication(applicationId: string) {
    await Ds_applicationsService.delete(applicationId);
  },

  /**
   * AI判断（承認グループ専用、2026-12-16。docs/AI_DECISION_GROUP_ONLY.md）。
   * 材料はすべて**操作している本人の権限で**読む。読めない案件は Dataverse が返さないので
   * AI にも渡らない。フローは AI を呼んで結果を返すだけで、保存もここで本人として行う。
   * 作れるのは担当の決裁者だけで、その判定はプラグインが保存時に行う。
   */
  async generateAiDecision(applicationId: string): Promise<AiDecisionRecord> {
    if (!GUID_PATTERN.test(applicationId)) throw new Error("申請を特定できませんでした。");
    const application = requireData(
      await Ds_applicationsService.get(applicationId),
      "getApplicationForAi",
    ) as Application;
    const group = application._ds_approvalgroupid_value;
    if (!group || !GUID_PATTERN.test(group) || application.ds_stage !== ApplicationStage.Submitted) {
      throw new Error("AI判断は、提出済みの承認グループの申請でだけ実行できます。");
    }
    const [messages, resources, decisionOptions, pastApplications] = await Promise.all([
      this.getMessages(applicationId),
      this.getResources(applicationId),
      this.getDecisionOptions(),
      this.getPastGroupApplications(group, application._ds_categoryid_value, applicationId),
    ]);
    const pastDecisions = await this.getDecisionsFor(pastApplications.map((a) => a.ds_applicationid));
    const similarCases = selectSimilarCases({
      target: application,
      applications: pastApplications,
      decisions: pastDecisions,
      decisionOptions,
    });
    const fingerprint = await computeInputFingerprint(application);
    const inputs = buildPromptInputs({ application, messages, resources, decisionOptions, similarCases });

    const response = requireData(
      await Application_GenerateAiDecisionService.Run({ text: JSON.stringify(inputs) }),
      "generateAiDecision",
    );
    if (response.ok !== "true") throw new Error("AI判断の生成に失敗しました。");
    const result = parseAiFlowResult(response.message);

    // 書く前に読み直す。材料が変わっていたら、古い材料の結果は残さない。
    const current = requireData(
      await Ds_applicationsService.get(applicationId),
      "getApplicationAfterAi",
    ) as Application;
    if (
      current.ds_stage !== ApplicationStage.Submitted ||
      (await computeInputFingerprint(current)) !== fingerprint
    ) {
      throw new Error("AI判断の実行中に申請が変わったため、結果を保存しませんでした。もう一度実行してください。");
    }
    return createAiDecision({
      applicationId,
      ds_name: `${application.ds_name} - AI判断`.slice(0, 100),
      ds_applicationsummary: result.applicationSummary,
      ds_conversationsummary: result.conversationSummary,
      ds_decisionoptiontext: result.recommendedOption.slice(0, 200),
      ds_comment: result.comment,
      ds_basis: buildAiDecisionBasis(
        result,
        Boolean(application.ds_regulationsnapshot?.trim()),
        similarCases.map((item) => item.title),
      ),
      ds_inputfingerprint: fingerprint,
    });
  },

  /**
   * 申請者の提出前の規程確認（2026-12-16）。フォームの入力と選んだパターンの規程だけを
   * AI に渡し、結果は保存せずに返す。Dataverse は読まない・書かない。
   */
  async checkRegulation(form: { title: string; body: string; dueDate?: string; regulation: string }): Promise<RegulationCheckView> {
    if (!form.body.trim() || !form.regulation.trim()) {
      throw new Error("本文と規程がそろってから確認できます。");
    }
    const response = requireData(
      await Application_GenerateAiDecisionService.Run({ text: JSON.stringify(buildRegulationCheckInputs(form)) }),
      "checkRegulation",
    );
    if (response.ok !== "true") throw new Error("規程の確認に失敗しました。");
    return toRegulationCheckView(parseAiFlowResult(response.message));
  },

  /** 同じ承認グループの決裁済み申請。読めるものだけが返る（本人の権限）。 */
  async getPastGroupApplications(groupId: string, categoryId: string | undefined, excludeId: string): Promise<Application[]> {
    // Same group and same pattern (category) only; no category means no past knowledge.
    if (!categoryId || !GUID_PATTERN.test(categoryId)) return [];
    return requireData(
      await Ds_applicationsService.getAll({
        filter: `_ds_approvalgroupid_value eq ${groupId} and _ds_categoryid_value eq ${categoryId} and ds_stage eq ${ApplicationStage.Decided} and ds_applicationid ne ${excludeId}`,
        orderBy: ["modifiedon desc"],
        top: SIMILAR_CASE_LIMIT,
      }),
      "getPastGroupApplications",
    ) as Application[];
  },

  async getDecisionsFor(applicationIds: string[]): Promise<Decision[]> {
    const ids = applicationIds.filter((id) => GUID_PATTERN.test(id));
    if (ids.length === 0) return [];
    return requireData(
      await readAllPages((options) => Ds_decisionsService.getAll(options), {
        filter: ids.map((id) => `_ds_applicationid_value eq ${id}`).join(" or "),
        orderBy: ["ds_decidedat desc"],
      }),
      "getDecisionsFor",
    ) as Decision[];
  },

  async createMessage(message: CreateMessage) {
    return requireData(
      await Ds_messagesService.create(
        stripUndefined({
          ds_name: message.ds_name,
          ds_body: message.ds_body,
          ds_kind: message.ds_kind,
          "ds_applicationid@odata.bind": bind(
            "ds_applications",
            message._ds_applicationid_value,
          ),
          "ds_parentmessageid@odata.bind": bind(
            "ds_messages",
            message._ds_parentmessageid_value,
          ),
        }) as Parameters<typeof Ds_messagesService.create>[0],
      ),
      "createMessage",
    ) as Message;
  },

  async markMentionRead(mentionId: string) {
    return requireData(
      await Ds_mentionsService.update(mentionId, { ds_isread: true }),
      "markMentionRead",
    ) as Mention;
  },

  async createMention(mention: CreateMention) {
    const created = requireData(
      await Ds_mentionsService.create(
        stripUndefined({
          ds_name: mention.ds_name,
          ds_isread: mention.ds_isread ?? false,
          "ds_messageid@odata.bind": bind(
            "ds_messages",
            mention._ds_messageid_value,
          ),
          "ds_targetuserid@odata.bind": bind(
            "systemusers",
            mention._ds_targetuserid_value,
          ),
        }) as Parameters<typeof Ds_mentionsService.create>[0],
      ),
      "createMention",
    ) as Mention;

    // グループ案件の既読化は共有権限で行う。旧案件だけ宛先に移管する。
    if (!mention.groupId && mention._ds_targetuserid_value) {
      try {
        await Ds_mentionsService.update(created.ds_mentionid, {
          ownerid: mention._ds_targetuserid_value,
          owneridtype: "systemuser",
        } as Parameters<typeof Ds_mentionsService.update>[1]);
      } catch (error) {
        console.warn("[DecisionFlow] mention ownership transfer failed", error);
      }
    }
    return created;
  },

  async createResource(resource: CreateResource) {
    return requireData(
      await Ds_applicationresourcesService.create(
        stripUndefined({
          ds_name: resource.ds_name,
          ds_description: resource.ds_description,
          ds_url: resource.ds_url,
          "ds_applicationid@odata.bind": bind(
            "ds_applications",
            resource._ds_applicationid_value,
          ),
        }) as Parameters<typeof Ds_applicationresourcesService.create>[0],
      ),
      "createResource",
    ) as ApplicationResource;
  },

  async deleteResource(resourceId: string) {
    await Ds_applicationresourcesService.delete(resourceId);
  },

  async createDecision(decision: CreateDecision) {
    const created = requireData(
      await Ds_decisionsService.create(
        stripUndefined({
          ds_name: decision.ds_name,
          ds_rationale: decision.ds_rationale,
          ds_decidedat: decision.ds_decidedat ?? new Date().toISOString(),
          ds_aisuggestionatdecision: decision.ds_aisuggestionatdecision,
          "ds_applicationid@odata.bind": bind(
            "ds_applications",
            decision._ds_applicationid_value,
          ),
          "ds_deciderid@odata.bind": bind(
            "systemusers",
            decision._ds_deciderid_value,
          ),
          "ds_decisionoptionid@odata.bind": bind(
            "ds_decisionoptions",
            decision._ds_decisionoptionid_value,
          ),
        }) as Parameters<typeof Ds_decisionsService.create>[0],
      ),
      "createDecision",
    ) as Decision;
    // **申請のステージはここで更新しない。** 判断者は `ds_application` を更新できず
    // （`ds_Decider` は Read のみ）、ここで書くと実利用者では必ず 403 になって
    // 呼び出し側の成功ハンドラごと落ちる。2026-08-15 に MinoDev2 で踏んだ。
    // ステージ更新と差し戻し時の submittedat クリアは `Decision_OnCreated` が持つ。
    // 反映は非同期になるので、画面側は反映を検知してから表示を切り替えること
    // （`isDecisionReflectedOnApplication`）。
    return created;
  },

  async createParticipant(participant: CreateParticipant) {
    return requireData(
      await Ds_participantsService.create(
        stripUndefined({
          ds_name: participant.ds_name,
          ds_role: participant.ds_role,
          ds_addedat: participant.ds_addedat ?? new Date().toISOString(),
          "ds_applicationid@odata.bind": bind(
            "ds_applications",
            participant._ds_applicationid_value,
          ),
          "ds_userid@odata.bind": bind(
            "systemusers",
            participant._ds_userid_value,
          ),
          "ds_addedbyid@odata.bind": bind(
            "systemusers",
            participant._ds_addedbyid_value,
          ),
        }) as Parameters<typeof Ds_participantsService.create>[0],
      ),
      "createParticipant",
    ) as Participant;
  },

  async addParticipantWithMention(input: {
    application: Pick<Application, "ds_applicationid" | "ds_name" | "_ds_approvalgroupid_value">;
    userId: string;
    userName: string;
    addedByUserId: string;
    addedByUserName: string;
  }): Promise<Participant> {
    const participant = await this.createParticipant({
      ds_name: `${input.application.ds_name} - ${input.userName}`,
      ds_role: ParticipantRole.Contributor,
      _ds_applicationid_value: input.application.ds_applicationid,
      _ds_userid_value: input.userId,
      _ds_addedbyid_value: input.addedByUserId,
    });

    if (input.userId === input.addedByUserId) {
      return participant;
    }

    const message = await this.createMessage({
      ds_name: `${input.application.ds_name} - 関係者追加通知`,
      ds_body: `${input.addedByUserName} さんがあなたを関係者に追加しました。`,
      ds_kind: MessageKind.System,
      _ds_applicationid_value: input.application.ds_applicationid,
    });

    await this.createMention({
      groupId: input.application._ds_approvalgroupid_value,
      ds_name: `${input.application.ds_name} - 関係者追加メンション`,
      ds_isread: false,
      _ds_messageid_value: message.ds_messageid,
      _ds_targetuserid_value: input.userId,
    });

    return participant;
  },

  async deleteParticipant({ participantId }: DeleteParticipantInput) {
    await Ds_participantsService.delete(participantId);
  },
};
