import React, { useEffect, useState } from "react";
import { api } from "../api";
import { formatResult } from "../format";
import { DEPTH_CONTINUOUS, DEPTH_NEW_ONLY } from "./Policy";

export default function Renew() {
  const [leases, setLeases] = useState([]);
  const [logs, setLogs] = useState([]);
  const [pol, setPol] = useState(null);
  const [lid, setLid] = useState(1);
  const [kind, setKind] = useState("T1");
  const [msg, setMsg] = useState("");
  const [msgBad, setMsgBad] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const [ls, rs, p] = await Promise.all([api.leases(), api.renewals(), api.policy()]);
    setLeases(ls);
    setLogs(rs);
    setPol(p);
    if (!ls.some((l) => l.id === lid) && ls.length) setLid(ls[0].id);
  };

  useEffect(() => {
    load().catch(console.error);
  }, []);

  const stopOn = pol?.stop_grant === "是";
  const depth = pol?.stop_depth || DEPTH_NEW_ONLY;
  const willBlock = stopOn && depth === DEPTH_CONTINUOUS;

  const doRenew = async () => {
    setBusy(true);
    try {
      const r = await api.renew({ 租约ID: lid, 种类: kind });
      const rejected = r && (r.结果 === "拒绝" || r.result === "拒绝");
      setMsgBad(!!rejected);
      setMsg(formatResult(r));
      await load();
    } catch (e) {
      setMsgBad(true);
      setMsg("续租请求失败：" + (e.message || e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <h1>续租鼓</h1>
      <p className="lead">
        按 T1 / T2 / 提前 续租。脉钉板若关掉提前续，提前种类会被拒；止授开启时，
        深度「只挡新Ack」放行已绑定租约续租，深度「连续租也挡」连续租一并拒绝。
      </p>

      {pol && (
        <div className={`depth-strip ${willBlock ? "live block" : stopOn ? "live" : "dormant"}`} data-testid="renew-depth-banner">
          <div className="depth-strip-head">
            <span className="depth-pin">当前口径</span>
            <strong>止授{pol.stop_grant} · 深度{depth}</strong>
            <span className={`depth-state ${willBlock ? "off" : "on"}`}>
              {willBlock
                ? "本窗内对已绑定租约的续租将被拒绝、到期不后移"
                : stopOn
                  ? "止授窗内：已绑定租约续租仍放行（只挡新 Ack）"
                  : "止授关闭：续租正常放行（开关是总闸）"}
            </span>
          </div>
        </div>
      )}

      <div className="panel">
        <div className="row">
          <label>租约ID
            <select value={lid} onChange={(e) => setLid(+e.target.value)} data-testid="renew-lease-select">
              {leases.map((l) => <option key={l.id} value={l.id}>{l.id} · {l.ip} · {l.state} · 到期 {l.expire_at}</option>)}
            </select>
          </label>
          <label>种类
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option>T1</option><option>T2</option><option>提前</option>
            </select>
          </label>
          <button onClick={doRenew} disabled={busy} data-testid="renew-btn">
            {busy ? "续租中…" : "续租"}
          </button>
          <button className="secondary" onClick={load}>刷新</button>
        </div>
        {msg && <div className={`msg ${msgBad ? "msg-bad" : ""}`} data-testid="renew-msg">{msg}</div>}
      </div>
      <div className="panel">
        <table data-testid="renew-table">
          <thead><tr><th>ID</th><th>租约</th><th>种类</th><th>结果</th><th>说明</th><th>时间</th></tr></thead>
          <tbody>
            {logs.map((r) => (
              <tr key={r.id} data-testid={`renew-row-${r.id}`}>
                <td>{r.id}</td>
                <td>{r.lease_id}</td>
                <td>{r.kind}</td>
                <td>
                  <span className={`result-pill ${r.result === "成功" ? "ok" : "bad"}`}>
                    {r.result}
                  </span>
                </td>
                <td>{r.detail}</td>
                <td>{r.at}</td>
              </tr>
            ))}
            {logs.length === 0 && <tr><td colSpan={6} className="muted-note">续租鼓暂无记录</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
