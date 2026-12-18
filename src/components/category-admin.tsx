import { useState } from "react";
import { Pencil, Plus, Save, Trash2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export interface CategoryItem {
  id: string;
  name: string;
  description: string;
  template: string;
  regulationText: string;
  sortOrder: number;
  groupLabel?: string;
}

export interface CategoryDraft {
  name: string;
  description: string;
  template: string;
  regulationText: string;
  sortOrder: number;
}

interface CategoryAdminProps {
  items: CategoryItem[];
  title: string;
  description: string;
  targetGroupLabel?: string;
  canEdit: boolean;
  onSave?: (id: string, draft: CategoryDraft) => void;
  onAdd?: (draft: CategoryDraft) => void;
  onDelete?: (id: string) => void;
}

const EMPTY_DRAFT: CategoryDraft = {
  name: "",
  description: "",
  template: "",
  regulationText: "",
  sortOrder: 0,
};

function toDraft(item: CategoryItem): CategoryDraft {
  return {
    name: item.name,
    description: item.description,
    template: item.template,
    regulationText: item.regulationText,
    sortOrder: item.sortOrder,
  };
}

function CategoryFormFields({
  idPrefix,
  draft,
  onChange,
  autoFocusName = false,
}: {
  idPrefix: string;
  draft: CategoryDraft;
  onChange: (updater: (prev: CategoryDraft) => CategoryDraft) => void;
  autoFocusName?: boolean;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_8rem] gap-4 items-end">
        <div className="space-y-1.5 min-w-0">
          <Label htmlFor={`${idPrefix}-name`}>
            カテゴリ名
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              ・必須
            </span>
          </Label>
          <Input
            id={`${idPrefix}-name`}
            autoFocus={autoFocusName}
            value={draft.name}
            onChange={(e) =>
              onChange((prev) => ({ ...prev, name: e.target.value }))
            }
            placeholder="例: 特別値引き申請"
          />
        </div>
        <div className="space-y-1.5 min-w-0">
          <Label htmlFor={`${idPrefix}-order`}>表示順</Label>
          <Input
            id={`${idPrefix}-order`}
            type="number"
            value={String(draft.sortOrder)}
            onChange={(e) =>
              onChange((prev) => ({
                ...prev,
                sortOrder: Number(e.target.value || 0),
              }))
            }
            placeholder="任意"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-desc`}>説明</Label>
        <Textarea
          id={`${idPrefix}-desc`}
          rows={2}
          value={draft.description}
          onChange={(e) =>
            onChange((prev) => ({ ...prev, description: e.target.value }))
          }
          placeholder="このカテゴリの用途や対象範囲"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5 min-w-0">
          <Label htmlFor={`${idPrefix}-template`}>推奨フォーマット</Label>
          <Textarea
            id={`${idPrefix}-template`}
            rows={4}
            value={draft.template}
            onChange={(e) =>
              onChange((prev) => ({ ...prev, template: e.target.value }))
            }
            placeholder="例: 【目的】【内容】【金額・期限】"
          />
        </div>
        <div className="space-y-1.5 min-w-0">
          <Label htmlFor={`${idPrefix}-reg`}>レギュレーション</Label>
          <Textarea
            id={`${idPrefix}-reg`}
            rows={4}
            value={draft.regulationText}
            onChange={(e) =>
              onChange((prev) => ({ ...prev, regulationText: e.target.value }))
            }
            placeholder="提出前確認と判断者向けAI判断で参照する規程・条件"
          />
        </div>
      </div>
    </div>
  );
}

export function CategoryAdmin({
  items,
  title,
  description,
  targetGroupLabel,
  canEdit,
  onSave,
  onAdd,
  onDelete,
}: CategoryAdminProps) {
  const [adding, setAdding] = useState(false);
  const [newDraft, setNewDraft] = useState<CategoryDraft>({
    ...EMPTY_DRAFT,
    sortOrder: items.length + 1,
  });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<CategoryDraft>(EMPTY_DRAFT);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const openAdd = () => {
    setEditingId(null);
    setConfirmDeleteId(null);
    setNewDraft({
      ...EMPTY_DRAFT,
      sortOrder: items.length + 1,
    });
    setAdding(true);
  };

  const submitAdd = () => {
    if (!onAdd || !newDraft.name.trim()) return;
    onAdd(newDraft);
    setAdding(false);
    setNewDraft({ ...EMPTY_DRAFT, sortOrder: items.length + 2 });
  };

  const openEdit = (item: CategoryItem) => {
    setAdding(false);
    setConfirmDeleteId(null);
    setEditingId(item.id);
    setEditDraft(toDraft(item));
  };

  const submitEdit = (id: string) => {
    if (!onSave || !editDraft.name.trim()) return;
    onSave(id, editDraft);
    setEditingId(null);
  };

  return (
    <Card className="w-full">
      <CardHeader className="pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <CardTitle>{title}</CardTitle>
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-primary-foreground">
                {items.length}
              </span>
            </div>
            <CardDescription>{description}</CardDescription>
          </div>
          {canEdit && onAdd && !adding && (
            <Button type="button" size="sm" onClick={openAdd}>
              <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
              カテゴリを追加
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {adding && (
          <div className="rounded-xl border border-primary/40 bg-muted/30 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">新しいカテゴリを追加</h3>
              {targetGroupLabel && (
                <Badge variant="secondary">{targetGroupLabel}</Badge>
              )}
            </div>
            <CategoryFormFields
              idPrefix="cat-new"
              draft={newDraft}
              onChange={setNewDraft}
              autoFocusName
            />
            <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setAdding(false)}
              >
                キャンセル
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!newDraft.name.trim()}
                onClick={submitAdd}
              >
                <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                追加
              </Button>
            </div>
          </div>
        )}

        {items.length === 0 ? (
          <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
            カテゴリがまだ登録されていません。
          </p>
        ) : (
          <ul className="divide-y divide-border border-t">
            {items.map((item) => {
              const isEditing = editingId === item.id;
              const isConfirmingDelete = confirmDeleteId === item.id;
              const hasReg = Boolean(item.regulationText.trim());
              const hasTemplate = Boolean(item.template.trim());

              return (
                <li key={item.id} className="py-4 first:pt-4 last:pb-1">
                  {isEditing ? (
                    <div className="rounded-xl border border-primary/40 bg-muted/20 p-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-semibold">
                          カテゴリを編集
                        </span>
                        {item.groupLabel && (
                          <Badge variant="secondary">{item.groupLabel}</Badge>
                        )}
                      </div>
                      <CategoryFormFields
                        idPrefix={`cat-${item.id}`}
                        draft={editDraft}
                        onChange={setEditDraft}
                        autoFocusName
                      />
                      <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setEditingId(null)}
                        >
                          キャンセル
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={!editDraft.name.trim()}
                          onClick={() => submitEdit(item.id)}
                        >
                          <Save className="mr-1.5 h-4 w-4" aria-hidden="true" />
                          保存
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-foreground break-words">
                            {item.name}
                          </span>
                          {item.groupLabel && (
                            <Badge variant="secondary">{item.groupLabel}</Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span>表示順 {item.sortOrder}</span>
                          <span>
                            {hasTemplate ? "テンプレート設定済み" : "テンプレート未設定"}
                          </span>
                          <span>
                            {hasReg ? "レギュレーションあり" : "レギュレーション未設定"}
                          </span>
                        </div>
                        {item.description.trim() && (
                          <p className="text-sm text-muted-foreground break-words">
                            {item.description}
                          </p>
                        )}
                        {!canEdit && (hasTemplate || hasReg) && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                            {hasTemplate && (
                              <div className="rounded-lg bg-muted/40 p-2.5 text-xs">
                                <p className="font-medium text-muted-foreground mb-1">
                                  推奨フォーマット
                                </p>
                                <p className="whitespace-pre-wrap break-words text-foreground">
                                  {item.template}
                                </p>
                              </div>
                            )}
                            {hasReg && (
                              <div className="rounded-lg bg-muted/40 p-2.5 text-xs">
                                <p className="font-medium text-muted-foreground mb-1">
                                  レギュレーション
                                </p>
                                <p className="whitespace-pre-wrap break-words text-foreground">
                                  {item.regulationText}
                                </p>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {canEdit && (
                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {isConfirmingDelete ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                戻る
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="destructive"
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  onDelete?.(item.id);
                                }}
                              >
                                <Trash2
                                  className="mr-1.5 h-4 w-4"
                                  aria-hidden="true"
                                />
                                削除を確定
                              </Button>
                            </>
                          ) : (
                            <>
                              {onSave && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  onClick={() => openEdit(item)}
                                >
                                  <Pencil
                                    className="mr-1.5 h-3.5 w-3.5"
                                    aria-hidden="true"
                                  />
                                  編集
                                </Button>
                              )}
                              {onDelete && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => {
                                    setEditingId(null);
                                    setConfirmDeleteId(item.id);
                                  }}
                                  className="bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive"
                                >
                                  削除
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
