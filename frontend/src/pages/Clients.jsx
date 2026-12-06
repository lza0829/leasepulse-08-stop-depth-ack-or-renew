import React, { useEffect, useMemo, useState } from "react";
import { api } from "../api";

export default function Clients() {
  const [rows, setRows] = useState([]);
  const [leases, setLeases] = useState([]);
  const [renewals, setRenewals] = useState([]);
  const [pol, setPol] = useState(null);
  const [cid, setCid] = useState(1);

  const load = async () => {
    const [cs, ls, rs, p] = await Promise.all([
      api.clients(),
      api.leases(),
      api.renewals(),
      api.policy(),
    ]);
    setRows(cs);
    setLeases(ls);
    setRenewals(rs);
    setPol(p);
    if (!cs.some((c) => c.id === cid) && cs.length) setCid(cs[0].id);
  };

  useEffect(() => {
    load().catch(console.error);
  }, []);

  const selected = useMemo(() => rows.find((c) => c.id === cid) || null, [rows, cid]);
  const clientLeases = useMemo(
    () => leases.filter((l) => l.client_id === cid),
    [leases, cid],
  );
  const leaseIds = useMemo(() => new Set(clientLeases.map((l) => l.id)), [clientLeases]);
  const clientRenewals = useMemo(
    () => renewals.filter((r) => leaseIds.has(r.lease_id)).slice(0, 8),
    [renewals, leaseIds],
  );

  return (
    <div className="page">
      <h1>客户端签</h1>
      <p className="lead">
        MAC 与主机名。索址单要先认到客户端，再走 Discover。下方可切端对照：
        切到端乙-1 看它已绑定租约在同一止授深度下的续租结论，再切回端甲-1——深度是脉钉板上的全局一条口径，不随客户端切换改口。
      </p>

      <div className="panel" data-testid="client-switch-panel">
        <div className="row">
          <label>
            切端对照
            <select data-testid="client-switch" value={cid} onChange={(e) => setCid(+e.target.value)}>
              {rows.map((c) => (
                <option key={c.id} value={c.id}>{c.id} · {c.hostname} · {c.mac}</option>
              ))}
            </select>
          </label>
          <button className="secondary" onClick={load}>刷新</button>
          {pol && (
            <span className={`depth-state ${pol.stop_grant === "是" ? "on" : "off"}`} data-testid="client-depth-conclusion">
              全局口径：止授{pol.stop_grant} · 深度{pol.stop_depth}
            </span>
          )}
        </div>

        {selected && (
          <div className="client-detail">
            <div className="seam-title">
              当前端：{selected.hostname}（ID {selected.id}，首选池 {selected.preferred_pool_id}）
              {selected.note ? ` · ${selected.note}` : ""}
            </div>
            <table data-testid="client-lease-table">
              <thead><tr><th>租约ID</th><th>IP</th><th>态</th><th>绑定时刻</th><th>到期时刻</th></tr></thead>
              <tbody>
                {clientLeases.map((l) => (
                  <tr key={l.id} data-testid={`client-lease-${l.id}`}>
                    <td>{l.id}</td><td>{l.ip}</td>
                    <td>{l.state}</td><td>{l.bound_at}</td><td>{l.expire_at}</td>
                  </tr>
                ))}
                {clientLeases.length === 0 && (
                  <tr><td colSpan={5} className="muted-note">该客户端暂无租约（止授窗内新索址会被拒在拒授壁）</td></tr>
                )}
              </tbody>
            </table>
            <div className="seam-title" style={{ marginTop: 14 }}>该端最近续租鼓迹</div>
            <table data-testid="client-renew-table">
              <thead><tr><th>鼓ID</th><th>租约</th><th>种类</th><th>结果</th><th>说明</th><th>时间</th></tr></thead>
              <tbody>
                {clientRenewals.map((r) => (
                  <tr key={r.id}>
                    <td>{r.id}</td><td>{r.lease_id}</td><td>{r.kind}</td>
                    <td><span className={`result-pill ${r.result === "成功" ? "ok" : "bad"}`}>{r.result}</span></td>
                    <td>{r.detail}</td><td>{r.at}</td>
                  </tr>
                ))}
                {clientRenewals.length === 0 && (
                  <tr><td colSpan={6} className="muted-note">该端暂无续租记录</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel">
        <table>
          <thead><tr><th>ID</th><th>MAC</th><th>主机名</th><th>首选池</th><th>备注</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}><td>{r.id}</td><td>{r.mac}</td><td>{r.hostname}</td><td>{r.preferred_pool_id}</td><td>{r.note}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
