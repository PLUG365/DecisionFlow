import { useState } from "react";
import { ExternalLink, Plus, Trash2 } from "lucide-react";

import { ListTable, type TableColumn } from "@/components/list-table";
import { ResourceFormModal } from "@/components/resource-form-modal";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  useApplications,
  useCurrentSystemUser,
  useDecisionFlowData,
  useDeleteResource,
  useIsAdmin,
  useIsApplicant,
  useResources,
} from "@/hooks/use-decisionflow";
import { canManageApplicationResources, normalizeGuid } from "@/lib/decisionflow-utils";
import { getApprovalAccess, canDeleteOwnResource, type ApprovalAccessInput } from "@/lib/approval-access";
import { groupsEnabled } from "@/lib/approval-groups";
import { getOperationErrorMessage } from "@/lib/operation-error";
import { type ApplicationResource } from "@/types/decisionflow";
import { useNotification } from "@/hooks/use-notification";

type ResourceRow = ApplicationResource & Record<string, unknown>;

export default function ResourcesPage() {
  const toast = useNotification();
  const { data: resources = [] } = useResources();
  const { data: applications = [] } = useApplications();
  const { data: isAdmin, isLoading: isAdminLoading } = useIsAdmin();
  const { data: isApplicant, isLoading: isApplicantLoading } = useIsApplicant();
  const deleteResource = useDeleteResource();
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [resourceToDelete, setResourceToDelete] =
    useState<ApplicationResource | null>(null);
  const { data } = useDecisionFlowData();
  const { systemUserId, isLoading: isIdentityLoading } = useCurrentSystemUser();
  if (isAdminLoading || isApplicantLoading || (groupsEnabled && isIdentityLoading)) return <div />;

  const legacyManage = canManageApplicationResources({ isAdmin, isApplicant });
  const applicationMap = new Map<string, string>();
  const grouped = new Map<string, ApprovalAccessInput>();
  const applicationOptions: { value: string; label: string }[] = [];
  for (const application of applications) {
    const applicationId = normalizeGuid(application.ds_applicationid);
    if (!applicationId) continue;
    const groupId = normalizeGuid(application._ds_approvalgroupid_value);
    let canAdd = legacyManage;
    if (groupId) {
      const group = data?.approvalGroups?.find(item => normalizeGuid(item.ds_approvalgroupid) === groupId);
      const input = {
        application, currentSystemUserId: systemUserId,
        approverIds: group?.approverIds ?? [], participants: data?.participants ?? [], isAdmin,
      };
      const access = getApprovalAccess(input);
      if (!access.canRead) continue;
      grouped.set(applicationId, input);
      canAdd = access.canAddResource;
    }
    applicationMap.set(applicationId, application.ds_name);
    // Without groups the form keeps listing every application, as before.
    if (canAdd || !groupsEnabled) applicationOptions.push({ value: application.ds_applicationid, label: application.ds_name });
  }
  const visibleResources = groupsEnabled
    ? resources.filter(resource => applicationMap.has(normalizeGuid(resource._ds_applicationid_value) ?? ""))
    : resources;
  const canDelete = (resource: ApplicationResource) => {
    if (!groupsEnabled) return legacyManage;
    const id = normalizeGuid(resource._ds_applicationid_value);
    if (!id || !applicationMap.has(id)) return false;
    const input = grouped.get(id);
    return input ? canDeleteOwnResource(input, resource) : legacyManage;
  };
  const selected = resourceToDelete && visibleResources.find(resource =>
    resource.ds_applicationresourceid === resourceToDelete.ds_applicationresourceid && canDelete(resource),
  );

  const handleDelete = () => {
    if (!selected) return;
    deleteResource.mutate(selected.ds_applicationresourceid, {
      onSuccess: () => {
        toast.success("関連資料リンクを削除しました");
        setResourceToDelete(null);
      },
      onError: (error) =>
        toast.error(
          getOperationErrorMessage(
            error,
            "関連資料リンクの削除に失敗しました。",
          ),
        ),
    });
  };

  const canManageResources = groupsEnabled ? applicationOptions.length > 0 : legacyManage;

  const columns: TableColumn<ResourceRow>[] = [
    { key: "ds_name", label: "タイトル", sortable: true },
    {
      key: "_ds_applicationid_value",
      label: "申請",
      render: (item) =>
        item._ds_applicationid_value
          ? (applicationMap.get(normalizeGuid(item._ds_applicationid_value) ?? "") ?? "")
          : "",
    },
    {
      key: "ds_url",
      label: "リンク",
      render: (item) =>
        item.ds_url ? (
          <Button variant="outline" size="sm" asChild>
            <a href={item.ds_url as string} target="_blank" rel="noreferrer">
              <ExternalLink className="mr-2 h-4 w-4" />
              開く
            </a>
          </Button>
        ) : null,
    },
    ...((groupsEnabled ? visibleResources.some(canDelete) : canManageResources)
      ? [
          {
            key: "actions",
            label: "操作",
            render: (item: ResourceRow) => canDelete(item) && (
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={(event) => {
                  event.stopPropagation();
                  setResourceToDelete(item);
                }}
                aria-label="関連資料リンクを削除"
              >
                <Trash2 className="h-4 w-4 text-destructive" />
              </Button>
            ),
          } satisfies TableColumn<ResourceRow>,
        ]
      : []),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">関連資料</h2>
          <p className="text-sm text-muted-foreground">
            申請に紐づくリンク資料を横断確認します。
          </p>
        </div>
        {canManageResources && (
          <Button onClick={() => setIsFormOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            資料を追加
          </Button>
        )}
      </div>
      <ListTable
        data={visibleResources as ResourceRow[]}
        columns={columns}
        searchKeys={["ds_name", "ds_description"]}
      />

      <ResourceFormModal
        key={groupsEnabled ? applicationOptions.map(option => option.value).join(",") : undefined}
        open={(!groupsEnabled || canManageResources) && isFormOpen}
        onOpenChange={setIsFormOpen}
        applicationOptions={applicationOptions}
      />

      <ConfirmDialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setResourceToDelete(null);
        }}
        title="関連資料リンクを削除しますか？"
        description={
          resourceToDelete
            ? `「${resourceToDelete.ds_name}」を削除します。この操作は取り消せません。`
            : "関連資料リンクを削除します。"
        }
        confirmLabel="削除"
        variant="destructive"
        onConfirm={handleDelete}
      />
    </div>
  );
}
