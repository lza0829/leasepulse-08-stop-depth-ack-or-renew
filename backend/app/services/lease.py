from __future__ import annotations
from app.db import db
from app.services.common import add_seconds, ip_from_pool, now, row, rows

# 止授深度口径：脉钉板新加的唯一深度开关，种子默认「只挡新Ack」。
# 同一止授窗口只守一条口径；开/关（stop_grant）代替不了深度。
DEPTH_NEW_ONLY = "只挡新Ack"      # 止授开启：未绑定新客户端 Discover/Request 拒授；已绑定租约续租照常
DEPTH_CONTINUOUS = "连续租也挡"   # 止授开启：新索址照拒；已绑定租约 T1/T2/提前续租一并拒绝
DEPTH_CHOICES = (DEPTH_NEW_ONLY, DEPTH_CONTINUOUS)


def log(conn, kind: str, detail: str) -> None:
    conn.execute("INSERT INTO events(kind, detail, at) VALUES (?,?,?)", (kind, detail, now()))


def policy(conn) -> dict:
    return row(conn.execute("SELECT * FROM policy WHERE id=1").fetchone())


def depth_of(pol: dict) -> str:
    """读出当前止授深度；旧库/异常值兜底为底座原有行为（只挡新 Ack）。"""
    d = pol.get("stop_depth")
    return d if d in DEPTH_CHOICES else DEPTH_NEW_ONLY


def list_pools() -> list[dict]:
    with db() as conn:
        return rows(conn.execute("SELECT * FROM pools ORDER BY id").fetchall())


def list_clients() -> list[dict]:
    with db() as conn:
        return rows(conn.execute("SELECT * FROM clients ORDER BY id").fetchall())


def list_offers() -> list[dict]:
    with db() as conn:
        return rows(conn.execute("SELECT * FROM offers ORDER BY id DESC").fetchall())


def list_leases() -> list[dict]:
    with db() as conn:
        return rows(conn.execute("SELECT * FROM leases ORDER BY id DESC").fetchall())


def list_renewals() -> list[dict]:
    with db() as conn:
        return rows(conn.execute("SELECT * FROM renewals ORDER BY id DESC").fetchall())


def list_naks() -> list[dict]:
    with db() as conn:
        return rows(
            conn.execute(
                """SELECT n.id, n.client_id, n.reason, n.at,
                          c.hostname AS client_name, c.mac AS client_mac
                   FROM naks n LEFT JOIN clients c ON c.id = n.client_id
                   ORDER BY n.id DESC"""
            ).fetchall()
        )


def list_half() -> list[dict]:
    with db() as conn:
        return rows(conn.execute("SELECT * FROM half_nego ORDER BY id DESC").fetchall())


def list_occupancy() -> list[dict]:
    with db() as conn:
        return rows(conn.execute("SELECT * FROM occupancy ORDER BY ip").fetchall())


def list_events() -> list[dict]:
    with db() as conn:
        return rows(conn.execute("SELECT * FROM events ORDER BY id DESC LIMIT 80").fetchall())


def get_policy() -> dict:
    with db() as conn:
        return policy(conn)


def set_policy(fields: dict) -> dict:
    allowed = {
        "lease_sec", "t1_ratio", "t2_ratio", "early_renew", "sticky_ip",
        "conflict_probe", "stop_grant", "stop_depth",
    }
    vals = {k: v for k, v in fields.items() if k in allowed}
    if not vals:
        raise ValueError("无有效字段")
    if "stop_grant" in vals and vals["stop_grant"] not in ("是", "否"):
        raise ValueError("止授只能是 是/否")
    if "stop_depth" in vals and vals["stop_depth"] not in DEPTH_CHOICES:
        raise ValueError(f"止授深度只能是 {'/'.join(DEPTH_CHOICES)}")
    sets = ", ".join(f"{k}=?" for k in vals)
    with db() as conn:
        conn.execute(f"UPDATE policy SET {sets} WHERE id=1", tuple(vals.values()))
        log(conn, "脉钉", str(vals))
        return policy(conn)


def _used_hosts(conn, pool_id: int) -> set[int]:
    used = set()
    for r in conn.execute(
        "SELECT ip FROM leases WHERE pool_id=? AND state IN ('绑定','续租中','将到期')",
        (pool_id,),
    ):
        used.add(int(r["ip"].rsplit(".", 1)[-1]))
    for r in conn.execute(
        "SELECT ip FROM offers WHERE pool_id=? AND state='待确认'",
        (pool_id,),
    ):
        used.add(int(r["ip"].rsplit(".", 1)[-1]))
    return used


def _pick_ip(conn, pool: dict, client: dict) -> str | None:
    pol = policy(conn)
    used = _used_hosts(conn, pool["id"])
    if pol.get("sticky_ip") == "是":
        last = row(
            conn.execute(
                "SELECT ip FROM leases WHERE client_id=? AND pool_id=? ORDER BY id DESC LIMIT 1",
                (client["id"], pool["id"]),
            ).fetchone()
        )
        if last:
            host = int(last["ip"].rsplit(".", 1)[-1])
            if host not in used and pool["start_host"] <= host <= pool["end_host"]:
                return last["ip"]
    for host in range(pool["start_host"], pool["end_host"] + 1):
        if host not in used:
            return ip_from_pool(pool["network"], host)
    return None


def discover(client_id: int, xid: str) -> dict:
    with db() as conn:
        pol = policy(conn)
        depth = depth_of(pol)
        if pol.get("stop_grant") == "是":
            reason = f"止授中拒 Discover（深度：{depth}）"
            conn.execute(
                "INSERT INTO naks(client_id, reason, at) VALUES (?,?,?)",
                (client_id, reason, now()),
            )
            log(conn, "拒授", f"client={client_id} 止授 depth={depth} 拒Discover xid={xid}")
            return {"结果": "拒授", "说明": f"止授中（深度：{depth}）", "止授深度": depth}
        client = row(conn.execute("SELECT * FROM clients WHERE id=?", (client_id,)).fetchone())
        if not client:
            raise ValueError("无此客户端")
        pool_id = client["preferred_pool_id"] or 1
        pool = row(conn.execute("SELECT * FROM pools WHERE id=?", (pool_id,)).fetchone())
        ip = _pick_ip(conn, pool, client)
        if not ip:
            conn.execute(
                "INSERT INTO naks(client_id, reason, at) VALUES (?,?,?)",
                (client_id, "池耗尽", now()),
            )
            log(conn, "拒授", f"池耗尽 client={client_id}")
            return {"结果": "拒授", "说明": "池耗尽"}
        if pol.get("conflict_probe") == "是":
            # demo: host ending with 9 treated as conflict
            if ip.endswith(".9"):
                alt = _pick_ip(conn, pool, client)
                # mark .9 used fictively by inserting a phantom occupancy without lease
                conn.execute(
                    "INSERT OR REPLACE INTO occupancy(ip, lease_id, client_mac, state, at) VALUES (?,?,?,?,?)",
                    (ip, None, "冲突探测", "冲突", now()),
                )
                used = _used_hosts(conn, pool["id"])
                used.add(int(ip.rsplit(".", 1)[-1]))
                ip = None
                for host in range(pool["start_host"], pool["end_host"] + 1):
                    if host not in used:
                        ip = ip_from_pool(pool["network"], host)
                        break
                if not ip:
                    return {"结果": "拒授", "说明": "冲突后无空闲"}
        cur = conn.execute(
            "INSERT INTO offers(client_id, pool_id, ip, xid, state, at) VALUES (?,?,?,?,?,?)",
            (client_id, pool["id"], ip, xid, "待确认", now()),
        )
        oid = cur.lastrowid
        conn.execute(
            "INSERT INTO half_nego(client_id, offer_id, stage, state, at) VALUES (?,?,?,?,?)",
            (client_id, oid, "已Offer待Request", "进行中", now()),
        )
        log(conn, "索址", f"Discover→Offer {ip} xid={xid}")
        return {"结果": "完成", "OfferID": oid, "IP": ip, "XID": xid}


def request_ack(offer_id: int, requested_ip: str | None = None) -> dict:
    with db() as conn:
        pol = policy(conn)
        depth = depth_of(pol)
        off = row(conn.execute("SELECT * FROM offers WHERE id=?", (offer_id,)).fetchone())
        if pol.get("stop_grant") == "是":
            # 止授深度只管“新 Ack”这一档：无论深度是哪一档，未完成的 Request/Ack 都拒，
            # 并在拒授壁留可检索迹（能认到 Offer 客户端时落 naks）。
            if off:
                reason = f"止授中拒 Request/Ack（深度：{depth}）"
                conn.execute(
                    "INSERT INTO naks(client_id, reason, at) VALUES (?,?,?)",
                    (off["client_id"], reason, now()),
                )
                log(conn, "拒授", f"client={off['client_id']} offer={offer_id} 止授 depth={depth} 拒Request")
            else:
                log(conn, "拒授", f"offer={offer_id} 止授 depth={depth} 拒Request（Offer不存在）")
            return {"结果": "拒授", "说明": f"止授中（深度：{depth}）", "止授深度": depth}
        if not off or off["state"] != "待确认":
            raise ValueError("无有效 Offer")
        req_ip = requested_ip or off["ip"]
        if req_ip != off["ip"]:
            conn.execute(
                "INSERT INTO naks(client_id, reason, at) VALUES (?,?,?)",
                (off["client_id"], f"Request地址{req_ip}与Offer不符", now()),
            )
            conn.execute("UPDATE offers SET state='作废' WHERE id=?", (offer_id,))
            conn.execute(
                "UPDATE half_nego SET state='失败' WHERE offer_id=? AND state='进行中'",
                (offer_id,),
            )
            log(conn, "拒授", f"NAK offer={offer_id}")
            return {"结果": "拒授", "说明": "Request与Offer不符"}
        lease_sec = int(pol["lease_sec"])
        t1 = int(lease_sec * float(pol["t1_ratio"]))
        t2 = int(lease_sec * float(pol["t2_ratio"]))
        t0 = now()
        cur = conn.execute(
            """INSERT INTO leases(client_id, pool_id, ip, state, bound_at, t1_at, t2_at, expire_at, xid)
               VALUES (?,?,?,?,?,?,?,?,?)""",
            (
                off["client_id"],
                off["pool_id"],
                off["ip"],
                "绑定",
                t0,
                add_seconds(t0, t1),
                add_seconds(t0, t2),
                add_seconds(t0, lease_sec),
                off["xid"],
            ),
        )
        lid = cur.lastrowid
        client = row(conn.execute("SELECT * FROM clients WHERE id=?", (off["client_id"],)).fetchone())
        conn.execute(
            "INSERT OR REPLACE INTO occupancy(ip, lease_id, client_mac, state, at) VALUES (?,?,?,?,?)",
            (off["ip"], lid, client["mac"], "占用", t0),
        )
        conn.execute("UPDATE offers SET state='已Ack' WHERE id=?", (offer_id,))
        conn.execute(
            "UPDATE half_nego SET state='完成' WHERE offer_id=? AND state='进行中'",
            (offer_id,),
        )
        log(conn, "授址", f"Ack lease={lid} ip={off['ip']}")
        return {"结果": "完成", "租约ID": lid, "IP": off["ip"]}


def renew(lease_id: int, kind: str = "T1") -> dict:
    with db() as conn:
        pol = policy(conn)
        lease = row(conn.execute("SELECT * FROM leases WHERE id=?", (lease_id,)).fetchone())
        if not lease or lease["state"] in ("已回收",):
            raise ValueError("无有效租约")
        depth = depth_of(pol)
        stop_on = pol.get("stop_grant") == "是"
        # 止授深度闸门：同一次止授窗口只守这一条口径。
        # 「连续租也挡」——已绑定租约的 T1/T2/提前续租在此明确拒绝，
        # 不 UPDATE 到期字段、不动占用映，只在续租鼓留拒绝迹与脉迹。
        if stop_on and depth == DEPTH_CONTINUOUS:
            ts = now()
            detail = f"止授深度「{DEPTH_CONTINUOUS}」：已绑定租约续租一并挡（{kind}），到期不后移"
            conn.execute(
                "INSERT INTO renewals(lease_id, kind, result, detail, at) VALUES (?,?,?,?,?)",
                (lease_id, kind, "拒绝", detail, ts),
            )
            log(conn, "续租", f"拒续 lease={lease_id} kind={kind} depth={depth}")
            return {
                "结果": "拒绝",
                "说明": detail,
                "租约ID": lease_id,
                "止授": "是",
                "止授深度": depth,
            }
        if pol.get("early_renew") == "否" and kind == "提前":
            conn.execute(
                "INSERT INTO renewals(lease_id, kind, result, detail, at) VALUES (?,?,?,?,?)",
                (lease_id, kind, "拒绝", "禁止提前续租", now()),
            )
            log(conn, "续租", f"拒提前 lease={lease_id}")
            return {"结果": "拒绝", "说明": "禁止提前续租"}
        lease_sec = int(pol["lease_sec"])
        t1 = int(lease_sec * float(pol["t1_ratio"]))
        t2 = int(lease_sec * float(pol["t2_ratio"]))
        t0 = now()
        new_expire = add_seconds(t0, lease_sec)
        conn.execute(
            "UPDATE leases SET state='续租中', bound_at=?, t1_at=?, t2_at=?, expire_at=? WHERE id=?",
            (t0, add_seconds(t0, t1), add_seconds(t0, t2), new_expire, lease_id),
        )
        conn.execute(
            "UPDATE leases SET state='绑定' WHERE id=?",
            (lease_id,),
        )
        detail = f"新到期 {new_expire}"
        if stop_on:
            # 「只挡新Ack」档：止授开启但已绑定租约仍可续，成功迹写明所守深度口径。
            detail += f"（止授深度：{depth}，已绑定租约可续）"
        conn.execute(
            "INSERT INTO renewals(lease_id, kind, result, detail, at) VALUES (?,?,?,?,?)",
            (lease_id, kind, "成功", detail, t0),
        )
        log(conn, "续租", f"lease={lease_id} kind={kind} stop={pol.get('stop_grant')} depth={depth}")
        resp = {"结果": "完成", "租约ID": lease_id, "到期": new_expire}
        if stop_on:
            resp["止授"] = "是"
            resp["止授深度"] = depth
        return resp


def expire_reclaim(lease_id: int) -> dict:
    with db() as conn:
        lease = row(conn.execute("SELECT * FROM leases WHERE id=?", (lease_id,)).fetchone())
        if not lease:
            raise ValueError("无此租约")
        conn.execute("UPDATE leases SET state='已回收' WHERE id=?", (lease_id,))
        conn.execute("DELETE FROM occupancy WHERE lease_id=?", (lease_id,))
        log(conn, "回收", f"lease={lease_id} ip={lease['ip']}")
        return {"结果": "完成", "IP": lease["ip"]}


def abandon_half(half_id: int) -> dict:
    with db() as conn:
        h = row(conn.execute("SELECT * FROM half_nego WHERE id=?", (half_id,)).fetchone())
        if not h or h["state"] != "进行中":
            raise ValueError("无进行中半协商")
        if h["offer_id"]:
            conn.execute("UPDATE offers SET state='作废' WHERE id=?", (h["offer_id"],))
        conn.execute("UPDATE half_nego SET state='已放弃' WHERE id=?", (half_id,))
        log(conn, "半协商", f"放弃 half={half_id}")
        return {"结果": "完成"}


def verify_snapshot() -> dict:
    with db() as conn:
        leases = rows(
            conn.execute(
                "SELECT id, ip, state, client_id FROM leases WHERE state IN ('绑定','续租中','将到期')"
            ).fetchall()
        )
        occ = rows(conn.execute("SELECT * FROM occupancy").fetchall())
        occ_ips = {o["ip"] for o in occ if o["state"] == "占用"}
        lease_ips = {l["ip"] for l in leases}
        return {
            "授址绑定数": len(leases),
            "占用数": len(occ_ips),
            "仅授址有": sorted(lease_ips - occ_ips),
            "仅占用有": sorted(occ_ips - lease_ips),
            "对齐": lease_ips == occ_ips,
        }
