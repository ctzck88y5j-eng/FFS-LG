import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { del, get, post, put } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Badge, Field, Modal, useAction } from "./ui";

export interface FamilyNode {
  id: string;
  parentId: string | null;
  code: string;
  name: string;
  active: boolean;
  path: string;
  level: number;
  products: number;
  total: number;
  children: number;
}

export const useFamilies = () =>
  useQuery<FamilyNode[]>({
    queryKey: ["families"],
    queryFn: () => get("/families"),
  });

/** Ids da família e de todas as subfamílias */
function subtree(list: FamilyNode[], id: string) {
  const ids = [id];
  for (let i = 0; i < ids.length; i++)
    for (const f of list) if (f.parentId === ids[i]) ids.push(f.id);
  return ids;
}

/** Lista de escolha com a árvore indentada (todos os níveis). */
export function FamilySelect({
  value,
  onChange,
  empty = "— sem família —",
  exclude,
  disabled,
  showPath = true,
}: {
  value: string;
  onChange: (v: string) => void;
  empty?: string;
  exclude?: string;
  disabled?: boolean;
  showPath?: boolean;
}) {
  const { data = [] } = useFamilies();
  const hidden = useMemo(
    () => (exclude ? new Set(subtree(data, exclude)) : new Set<string>()),
    [data, exclude],
  );
  const chosen = data.find((f) => f.id === value);
  return (
    <>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
      >
        <option value="">{empty}</option>
        {data
          .filter((f) => !hidden.has(f.id))
          .map((f) => (
            <option key={f.id} value={f.id} title={f.path}>
              {"\u00a0\u00a0\u00a0".repeat(f.level)}
              {f.level ? "└ " : ""}
              {f.name}
            </option>
          ))}
      </select>
      {showPath && chosen && chosen.level > 0 && (
        <span className="muted family-path">
          {chosen.path.split(" > ").join(" › ")}
        </span>
      )}
    </>
  );
}

/** Configuração → Famílias: árvore que abre e fecha em vários níveis. */
export function FamiliesTab() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const { run, busy } = useAction();
  const { data = [] } = useFamilies();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<Partial<FamilyNode> | null>(null);
  const [filter, setFilter] = useState("");

  const byId = useMemo(() => new Map(data.map((f) => [f.id, f])), [data]);
  const fold = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  // com pesquisa: mostra as famílias que coincidem e todos os seus antepassados
  const matches = useMemo(() => {
    if (!filter.trim()) return null;
    const keep = new Set<string>();
    for (const f of data)
      if (fold(f.name).includes(fold(filter.trim()))) {
        let cur: FamilyNode | undefined = f;
        while (cur) {
          keep.add(cur.id);
          cur = cur.parentId ? byId.get(cur.parentId) : undefined;
        }
      }
    return keep;
  }, [data, filter, byId]);

  const visible = data.filter((f) => {
    if (matches) return matches.has(f.id);
    let p = f.parentId;
    while (p) {
      if (!open.has(p)) return false;
      p = byId.get(p)?.parentId ?? null;
    }
    return true;
  });

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["families"] });
    qc.invalidateQueries({ queryKey: ["products"] });
  };
  const save = () =>
    run(async () => {
      const body = {
        name: edit!.name ?? "",
        code: edit!.code ?? "",
        parentId: edit!.parentId || null,
        active: edit!.active ?? true,
      };
      if (edit!.id) await put(`/families/${edit!.id}`, body);
      else await post("/families", body);
      if (body.parentId) setOpen((s) => new Set(s).add(body.parentId!));
      refresh();
      setEdit(null);
    }, "Família guardada");

  return (
    <>
      <div className="alert info" style={{ marginBottom: 12 }}>
        Organize os artigos em famílias e subfamílias, com quantos níveis
        precisar (ex.: Bebidas › Vinhos › Tintos › Douro). Toque em ▸ para abrir
        um nível. Na importação de artigos, a coluna <code>familia</code> aceita
        o caminho completo, por exemplo{" "}
        <code>Bebidas &gt; Vinhos &gt; Tintos</code>.
      </div>
      <div className="card flush">
        <div className="row" style={{ padding: 12, flexWrap: "wrap" }}>
          {can("MANAGER") && (
            <button
              className="btn primary"
              onClick={() =>
                setEdit({ name: "", code: "", parentId: null, active: true })
              }
            >
              + Nova família
            </button>
          )}
          <button
            className="btn small"
            onClick={() =>
              setOpen(new Set(data.filter((f) => f.children).map((f) => f.id)))
            }
          >
            Abrir tudo
          </button>
          <button className="btn small" onClick={() => setOpen(new Set())}>
            Fechar tudo
          </button>
          <input
            style={{ maxWidth: 260, marginLeft: "auto" }}
            placeholder="Procurar família"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
        <div className="family-tree">
          {!data.length && <div className="empty">Ainda não há famílias.</div>}
          {visible.map((f) => {
            const isOpen = !!matches || open.has(f.id);
            return (
              <div
                key={f.id}
                className={`family-row ${f.active ? "" : "cancelled"}`}
                style={{ paddingLeft: 12 + f.level * 22 }}
              >
                {f.children ? (
                  <button
                    className="family-toggle"
                    aria-label={isOpen ? "Fechar" : "Abrir"}
                    onClick={() => toggle(f.id)}
                  >
                    {isOpen ? "▾" : "▸"}
                  </button>
                ) : (
                  <span className="family-toggle" />
                )}
                <span
                  className="family-name"
                  onClick={() => f.children && toggle(f.id)}
                >
                  {f.code && <span className="muted">{f.code} · </span>}
                  {f.level === 0 ? <strong>{f.name}</strong> : f.name}
                </span>
                <span
                  className="muted family-count"
                  title="Artigos nesta família e nas subfamílias"
                >
                  {f.total} art.{f.children ? ` · ${f.children} subfam.` : ""}
                </span>
                {!f.active && <Badge label="Inativa" />}
                {can("MANAGER") && (
                  <span className="family-actions">
                    <button
                      className="btn small"
                      onClick={() =>
                        setEdit({
                          name: "",
                          code: "",
                          parentId: f.id,
                          active: true,
                        })
                      }
                    >
                      + Sub
                    </button>
                    <button
                      className="btn small"
                      onClick={() => setEdit({ ...f })}
                    >
                      Editar
                    </button>
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {edit && (
        <Modal
          title={
            edit.id
              ? `Editar ${edit.path}`
              : edit.parentId
                ? `Nova subfamília de ${byId.get(edit.parentId)?.path ?? ""}`
                : "Nova família"
          }
          onClose={() => setEdit(null)}
          footer={
            <>
              {edit.id && (
                <button
                  className="btn danger"
                  disabled={busy}
                  onClick={() =>
                    confirm(`Apagar a família "${edit.path}"?`) &&
                    run(async () => {
                      await del(`/families/${edit.id}`);
                      refresh();
                      setEdit(null);
                    }, "Família apagada")
                  }
                >
                  Apagar
                </button>
              )}
              <button
                className="btn primary"
                disabled={busy || !edit.name?.trim()}
                onClick={save}
              >
                Guardar
              </button>
            </>
          }
        >
          <div className="form-grid">
            <Field label="Nome">
              <input
                autoFocus
                value={edit.name ?? ""}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
                onKeyDown={(e) =>
                  e.key === "Enter" && edit.name?.trim() && save()
                }
              />
            </Field>
            <Field label="Código (opcional)">
              <input
                value={edit.code ?? ""}
                onChange={(e) => setEdit({ ...edit, code: e.target.value })}
              />
            </Field>
            <Field label="Fica dentro de" className="span-2">
              <FamilySelect
                value={edit.parentId ?? ""}
                onChange={(v) => setEdit({ ...edit, parentId: v || null })}
                empty="— nível principal —"
                exclude={edit.id}
              />
            </Field>
          </div>
          {edit.id && (
            <div className="row mt">
              <label className="field check">
                <input
                  type="checkbox"
                  checked={edit.active ?? true}
                  onChange={(e) =>
                    setEdit({ ...edit, active: e.target.checked })
                  }
                />{" "}
                Ativa
              </label>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
