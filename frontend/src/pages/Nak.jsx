import React, { useEffect, useMemo, useState } from "react";
import { api } from "../api";

export default function Nak() {
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const load = async () => {
    try {
      setRows(await api.naks());
      setErr("");
    } catch (e) {
      setErr(e.message || String(e));
    }
  };
  useEffect(() => {
    load().catch(console.error);
  }, []);

  const filtered = useMemo(() => {
    const kw = q.trim().toLowerCase();
    if (!kw) return rows;
    return rows.filter((r) =>
      [r.id, r.client_id, r.client_name, r.client_mac, r.reason, r.at]
        .filter((v) => v != null)
        .some((v) => String(v).toLowerCase().includes(kw)),
    );
  }, [rows, q]);

  return (
    <div className="page">
      <h1>拒授壁</h1>
      <p className="lead">
        池耗尽、止授（含两种止授深度）、Request 与 Offer 不符等，都会在这里留下拒授迹。
        可用检索框按客户端、主机名或「止授 / 深度」关键字回查。
      </p>
      <div className="panel">
        <div className="row">
          <label className="search-field">
            检索拒授迹
            <input
              data-testid="nak-search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="如：止授、连续租也挡、端甲-2、client=2"
            />
          </label>
          <button className="secondary" onClick={load}>刷新</button>
          <span className="muted-note">命中 {filtered.length} / 共 {rows.length} 条</span>
        </div>
        {err && <div className="msg msg-bad">加载失败：{err}</div>}
        <table data-testid="nak-table">
          <thead><tr><th>ID</th><th>客户端</th><th>原因</th><th>时间</th></tr></thead>
          <tbody>
            {filtered.map((r) => (
              <tr key={r.id} data-testid={`nak-row-${r.id}`}>
                <td>{r.id}</td>
                <td>
                  {r.client_id}
                  {r.client_name ? ` · ${r.client_name}` : ""}
                  {r.client_mac ? <div className="sub">{r.client_mac}</div> : null}
                </td>
                <td><span className={r.reason.includes("止授") ? "tag-reject" : ""}>{r.reason}</span></td>
                <td>{r.at}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={4} className="muted-note">没有匹配的拒授迹</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
