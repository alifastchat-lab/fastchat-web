import { useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";

export default function Admin() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  // UI filters
  const [onlyOpen, setOnlyOpen] = useState(true);

  async function loadReports() {
    setErr("");
    setLoading(true);

    try {
      // 1) reportları al
      const { data: reports, error } = await supabase
        .from("reports")
        .select("*")
        .order("created_at", { ascending: false });

      if (error) throw error;

      if (!reports || !reports.length) {
        setRows([]);
        return;
      }

      // 2) reporter_id + reported_id hamısını yığ
      const userIds = [...new Set(reports.flatMap((r) => [r.reporter_id, r.reported_id]))];

      // 3) profiles-dən username + is_banned götür
      const { data: profiles, error: pErr } = await supabase
        .from("profiles")
        .select("id, username, is_banned")
        .in("id", userIds);

      if (pErr) throw pErr;

      const pMap = new Map((profiles || []).map((p) => [p.id, p]));

      // 4) hər reported user üçün report sayını hesabla
      const countByReported = new Map();
      for (const r of reports) {
        countByReported.set(r.reported_id, (countByReported.get(r.reported_id) || 0) + 1);
      }

      // 5) merge
      const merged = reports.map((r) => {
        const reporter = pMap.get(r.reporter_id);
        const reported = pMap.get(r.reported_id);

        return {
          ...r,
          reporter_username: reporter?.username || r.reporter_id,
          reported_username: reported?.username || r.reported_id,
          reported_is_banned: !!reported?.is_banned,
          reported_report_count: countByReported.get(r.reported_id) || 0,
        };
      });

      setRows(merged);
    } catch (e) {
      setErr(e?.message || "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    if (!onlyOpen) return rows;
    return rows.filter((r) => r.status === "open");
  }, [rows, onlyOpen]);

  const total = rows.length;
  const openCount = useMemo(() => rows.filter((r) => r.status === "open").length, [rows]);

  async function setReportStatus(reportId, status) {
    setErr("");
    const { error } = await supabase.from("reports").update({ status }).eq("id", reportId);
    if (error) {
      setErr(error.message);
      return;
    }
    loadReports();
  }

  async function setUserBanned(userId, banned) {
    setErr("");
    const ok = confirm(banned ? "Bu user-i BAN edək?" : "Bu user-i UNBAN edək?");
    if (!ok) return;

    const { error } = await supabase.from("profiles").update({ is_banned: banned }).eq("id", userId);
    if (error) {
      setErr(error.message);
      return;
    }

    // İSTƏSƏN: BAN edəndə həmin user-in bütün OPEN reportlarını bağla:
    // if (banned) {
    //   await supabase.from("reports").update({ status: "closed" }).eq("reported_id", userId).eq("status", "open");
    // }

    loadReports();
  }

  return (
    <div style={{ padding: 20, fontFamily: "system-ui", color: "white", background: "#0b0b0b", minHeight: "100vh" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 38 }}>Admin Panel</h1>
          <div style={{ opacity: 0.85, marginTop: 6 }}>
            Total: <b>{total}</b> • Open: <b>{openCount}</b>
          </div>
        </div>

        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <label style={{ display: "flex", gap: 8, alignItems: "center", opacity: 0.9 }}>
            <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} />
            Yalnız OPEN
          </label>

          <button onClick={loadReports} style={{ padding: "10px 14px", cursor: "pointer" }}>
            Refresh
          </button>
        </div>
      </div>

      {loading && <div style={{ marginTop: 20 }}>Yüklənir...</div>}
      {err && <div style={{ marginTop: 20, color: "tomato" }}>❌ {err}</div>}

      <div style={{ marginTop: 20, display: "grid", gap: 12, maxWidth: 720 }}>
        {filtered.length ? (
          filtered.map((r) => (
            <div
              key={r.id}
              style={{
                border: "1px solid #333",
                borderRadius: 14,
                padding: 14,
                background: "#111",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <div style={{ fontWeight: 900 }}>
                  {r.status === "open" ? "🟥 OPEN" : "✅ CLOSED"}
                </div>

                <div style={{ fontSize: 12, opacity: 0.75 }}>
                  {new Date(r.created_at).toLocaleString()}
                </div>
              </div>

              <div style={{ marginTop: 10 }}>
                <b>Kimdən:</b> @{r.reporter_username}
              </div>

              <div style={{ marginTop: 4 }}>
                <b>Kimə:</b> @{r.reported_username}{" "}
                <span style={{ fontSize: 12, opacity: 0.75 }}>
                  (report sayı: <b>{r.reported_report_count}</b>)
                </span>
                {r.reported_is_banned && (
                  <span style={{ marginLeft: 10, fontSize: 12, opacity: 0.9 }}>⛔ BAN</span>
                )}
              </div>

              <div style={{ marginTop: 10 }}>
                <b>Səbəb:</b> {r.reason}
              </div>

              {/* Optional: message_id varsa göstər */}
              {r.message_id && (
                <div style={{ marginTop: 8, fontSize: 12, opacity: 0.8 }}>
                  <b>Message ID:</b> {r.message_id}
                </div>
              )}

              <div style={{ marginTop: 12, display: "flex", gap: 10, flexWrap: "wrap" }}>
                {/* Close / Open */}
                {r.status === "open" ? (
                  <button
                    onClick={() => setReportStatus(r.id, "closed")}
                    style={{
                      padding: "8px 12px",
                      cursor: "pointer",
                      borderRadius: 10,
                      border: "1px solid #333",
                      background: "#222",
                      color: "white",
                    }}
                  >
                    Close
                  </button>
                ) : (
                  <button
                    onClick={() => setReportStatus(r.id, "open")}
                    style={{
                      padding: "8px 12px",
                      cursor: "pointer",
                      borderRadius: 10,
                      border: "1px solid #333",
                      background: "transparent",
                      color: "white",
                      opacity: 0.9,
                    }}
                  >
                    Re-open
                  </button>
                )}

                {/* BAN / UNBAN */}
                {!r.reported_is_banned ? (
                  <button
                    onClick={() => setUserBanned(r.reported_id, true)}
                    style={{
                      padding: "8px 12px",
                      cursor: "pointer",
                      borderRadius: 10,
                      border: "1px solid #5a1a1a",
                      background: "#3b0a0a",
                      color: "white",
                    }}
                  >
                    BAN user
                  </button>
                ) : (
                  <button
                    onClick={() => setUserBanned(r.reported_id, false)}
                    style={{
                      padding: "8px 12px",
                      cursor: "pointer",
                      borderRadius: 10,
                      border: "1px solid #1a5a3a",
                      background: "#0a3b22",
                      color: "white",
                    }}
                  >
                    UNBAN user
                  </button>
                )}
              </div>
            </div>
          ))
        ) : (
          !loading && <div style={{ opacity: 0.8 }}>Report yoxdur</div>
        )}
      </div>
    </div>
  );
}
