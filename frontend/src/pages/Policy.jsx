import React, { useEffect, useState } from "react";
import { api } from "../api";
import { formatResult } from "../format";

export const DEPTH_NEW_ONLY = "只挡新Ack";
export const DEPTH_CONTINUOUS = "连续租也挡";
export const DEPTH_CHOICES = [DEPTH_NEW_ONLY, DEPTH_CONTINUOUS];

const DEPTH_HINT = {
  [DEPTH_NEW_ONLY]:
    "止授开启后：未绑定新客户端的 Discover / Request(Ack) 一律拒授并落拒授壁；同一时刻端甲-1 等已绑定租约的 T1/T2 续租照常成功，到期时刻后移，续租鼓留成功迹。",
  [DEPTH_CONTINUOUS]:
    "止授开启后：新客户端 Discover / Request 照样拒授；已绑定租约的 T1/T2/提前续租也一并明确拒绝，到期时刻不后移，续租鼓留拒绝迹（不是回收、也不是提前续开关）。",
};

export default function Policy() {
  const [pol, setPol] = useState(null);
  const [leaseSec, setLeaseSec] = useState(300);
  const [t1, setT1] = useState(0.5);
  const [t2, setT2] = useState(0.875);
  const [early, setEarly] = useState("是");
  const [sticky, setSticky] = useState("否");
  const [probe, setProbe] = useState("否");
  const [stop, setStop] = useState("否");
  const [depth, setDepth] = useState(DEPTH_NEW_ONLY);
  const [msg, setMsg] = useState("");
  const [msgBad, setMsgBad] = useState(false);

  const load = async () => {
    const p = await api.policy();
    setPol(p);
    setLeaseSec(p.lease_sec);
    setT1(p.t1_ratio);
    setT2(p.t2_ratio);
    setEarly(p.early_renew);
    setSticky(p.sticky_ip);
    setProbe(p.conflict_probe);
    setStop(p.stop_grant);
    setDepth(DEPTH_CHOICES.includes(p.stop_depth) ? p.stop_depth : DEPTH_NEW_ONLY);
  };

  useEffect(() => {
    load().catch((e) => {
      setMsgBad(true);
      setMsg("脉钉板加载失败：" + (e.message || e));
    });
  }, []);

  const dirty =
    !!pol &&
    (Number(leaseSec) !== Number(pol.lease_sec) ||
      Number(t1) !== Number(pol.t1_ratio) ||
      Number(t2) !== Number(pol.t2_ratio) ||
      early !== pol.early_renew ||
      sticky !== pol.sticky_ip ||
      probe !== pol.conflict_probe ||
      stop !== pol.stop_grant ||
      depth !== (DEPTH_CHOICES.includes(pol.stop_depth) ? pol.stop_depth : DEPTH_NEW_ONLY));

  const save = async () => {
    try {
      const r = await api.setPolicy({
        租约秒: leaseSec,
        T1比例: t1,
        T2比例: t2,
        允许提前续: early,
        粘滞地址: sticky,
        冲突探测: probe,
        止授: stop,
        止授深度: depth,
      });
      setMsgBad(false);
      setMsg("已钉上 · " + formatResult(r));
      await load();
    } catch (e) {
      setMsgBad(true);
      setMsg("保存被拒：" + (e.message || e));
    }
  };

  return (
    <div className="page">
      <h1>脉钉板</h1>
      <p className="lead">
        租约时长与续租节奏。<strong>止授</strong>是总闸：打开后未绑定新客户端的 Discover/Ack 必被挡；
        <strong>止授深度</strong>是本单钉的口径——只决定已绑定租约在止授窗口里还能不能续，开关代替不了深度。
      </p>

      <div className="panel">
        <div className="row">
          <label>
            租约秒
            <input type="number" value={leaseSec} onChange={(e) => setLeaseSec(+e.target.value || 0)} />
          </label>
          <label>
            T1比例
            <input type="number" step="0.01" value={t1} onChange={(e) => setT1(+e.target.value || 0)} />
          </label>
          <label>
            T2比例
            <input type="number" step="0.01" value={t2} onChange={(e) => setT2(+e.target.value || 0)} />
          </label>
          <label>
            允许提前续
            <select value={early} onChange={(e) => setEarly(e.target.value)}>
              <option>是</option>
              <option>否</option>
            </select>
          </label>
          <label>
            粘滞地址
            <select value={sticky} onChange={(e) => setSticky(e.target.value)}>
              <option>否</option>
              <option>是</option>
            </select>
          </label>
          <label>
            冲突探测
            <select value={probe} onChange={(e) => setProbe(e.target.value)}>
              <option>否</option>
              <option>是</option>
            </select>
          </label>
          <label>
            止授（总闸）
            <select value={stop} onChange={(e) => setStop(e.target.value)}>
              <option>否</option>
              <option>是</option>
            </select>
          </label>
          <label className="depth-field">
            止授深度（口径）
            <select
              data-testid="stop-depth"
              value={depth}
              onChange={(e) => setDepth(e.target.value)}
            >
              {DEPTH_CHOICES.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </label>
          <button onClick={save}>保存</button>
          <button
            className="secondary"
            onClick={async () => {
              await load();
              setMsgBad(false);
              setMsg("已放弃未保存改动，退回脉钉板已钉口径");
            }}
          >
            重置
          </button>
          <button className="secondary" onClick={() => load().catch(console.error)}>
            刷新
          </button>
        </div>

        <div className={`depth-strip ${stop === "是" ? "live" : "dormant"}`} data-testid="depth-strip">
          <div className="depth-strip-head">
            <span className="depth-pin">口径</span>
            <strong>{depth}</strong>
            <span className={`depth-state ${stop === "是" ? "on" : "off"}`}>
              {stop === "是" ? "止授开启 · 此深度正在生效" : "止授关闭 · 深度暂不生效（开关是总闸）"}
            </span>
            {dirty && <span className="dirty-badge" data-testid="dirty-badge">有未保存改动 · 未保存就离开将退回已钉口径</span>}
          </div>
          <p className="depth-hint">{DEPTH_HINT[depth]}</p>
        </div>

        {pol && (
          <div className="kpi">
            <div className="cell">
              <div className="n">{pol.lease_sec}</div>
              <div className="l">租约秒</div>
            </div>
            <div className="cell">
              <div className="n">{pol.t1_ratio}</div>
              <div className="l">T1</div>
            </div>
            <div className="cell">
              <div className="n">{pol.t2_ratio}</div>
              <div className="l">T2</div>
            </div>
            <div className="cell">
              <div className="n">{pol.early_renew}</div>
              <div className="l">提前续</div>
            </div>
            <div className="cell">
              <div className="n">{pol.sticky_ip}</div>
              <div className="l">粘滞</div>
            </div>
            <div className="cell">
              <div className="n">{pol.conflict_probe}</div>
              <div className="l">冲突探测</div>
            </div>
            <div className="cell">
              <div className={`n ${pol.stop_grant === "是" ? "tone-danger" : ""}`}>{pol.stop_grant}</div>
              <div className="l">止授</div>
            </div>
            <div className="cell">
              <div className={`n ${pol.stop_depth === DEPTH_CONTINUOUS ? "tone-warn" : "tone-mint"}`} style={{ fontSize: 16, lineHeight: 1.5 }}>
                {pol.stop_depth ?? "—"}
              </div>
              <div className="l">止授深度（已钉）</div>
            </div>
          </div>
        )}
        {msg && <div className={`msg ${msgBad ? "msg-bad" : ""}`} data-testid="policy-msg">{msg}</div>}
      </div>
    </div>
  );
}
