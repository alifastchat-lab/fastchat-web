import { useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";

function makeUsername(email) {
  const base = (email || "user").split("@")[0].replace(/[^a-zA-Z0-9_]/g, "");
  const rand = Math.floor(Math.random() * 10000);
  return `${base}_${rand}`;
}

export default function App() {
  const [session, setSession] = useState(null);

  // auth
  const [mode, setMode] = useState("login"); // "login" | "register"
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  // profile + chat
  const [myProfile, setMyProfile] = useState(null);

  const [search, setSearch] = useState("");
  const [searchRes, setSearchRes] = useState([]);

  const [peer, setPeer] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");

  // inbox
  const [inbox, setInbox] = useState([]);

  // ✅ BLOCK states
  const [isBlocked, setIsBlocked] = useState(false); // mən onu bloklamışam?
  const [blockedMe, setBlockedMe] = useState(false); // o məni bloklayıb?

  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState("");

  const myId = session?.user?.id || null;

  // ---------------- AUTH SESSION ----------------
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session ?? null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s ?? null));
    return () => sub.subscription.unsubscribe();
  }, []);

  // ---------------- PROFILE ----------------
  async function ensureProfile(user) {
    if (!user?.id) return null;

    // ✅ is_banned sütununu oxu
    const { data: existing, error: exErr } = await supabase
      .from("profiles")
      .select("*, is_banned")
      .eq("id", user.id)
      .maybeSingle();

    if (exErr) throw exErr;

    // ✅ BAN yoxlaması
    if (existing) {
      if (existing.is_banned) {
        throw new Error("⛔ Bu hesab BAN olunub.");
      }
      return existing;
    }

    const username = makeUsername(user.email);
    const { data, error } = await supabase
      .from("profiles")
      .insert({ id: user.id, username })
      .select("*")
      .single();

    if (error) throw error;

    // yeni profil yaradılıbsa da ehtiyat üçün
    if (data?.is_banned) {
      throw new Error("⛔ Bu hesab BAN olunub.");
    }

    return data;
  }

  useEffect(() => {
    (async () => {
      if (!session?.user) {
        setMyProfile(null);
        return;
      }
      try {
        const p = await ensureProfile(session.user);
        setMyProfile(p);
      } catch (e) {
        // ✅ BAN olarsa: sessiyanı bağla ki içəri girməsin
        const text = e?.message || "xəta";
        setMsg("❌ profile error: " + text);
        if (String(text).includes("BAN")) {
          try {
            await supabase.auth.signOut();
          } catch {}
          setSession(null);
          setMyProfile(null);
          setPeer(null);
          setMessages([]);
          setInbox([]);
          setIsBlocked(false);
          setBlockedMe(false);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user?.id]);

  // ---------------- LOGIN/REGISTER ----------------
  async function handleAuth(e) {
    e.preventDefault();
    setMsg("");
    setLoading(true);

    try {
      if (!email || !password) throw new Error("Email və password boş ola bilməz.");

      if (mode === "register") {
        const { data, error } = await supabase.auth.signUp({ email, password });
        if (error) throw error;

        if (!data.session) {
          setMsg("✅ Qeydiyyat oldu. Email confirmation varsa təsdiqlə, sonra login et.");
          return;
        }
        setSession(data.session);
        setMsg("✅ Qeydiyyat + login OK");
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;

        setSession(data.session);
        setMsg("✅ Login OK");
      }
    } catch (err) {
      setMsg("❌ " + (err?.message || "Xəta oldu"));
    } finally {
      setLoading(false);
    }
  }

  async function logout() {
    setMsg("");
    await supabase.auth.signOut();
    setSession(null);
    setPeer(null);
    setMessages([]);
    setInbox([]);
    setIsBlocked(false);
    setBlockedMe(false);
  }

  // ---------------- INBOX ----------------
  async function loadInbox() {
    if (!myId) return;

    const { data, error } = await supabase.rpc("inbox_for_user");
    if (error) {
      setMsg("❌ inbox error: " + error.message);
      return;
    }

    const rows = data || [];
    const peerIds = rows.map((r) => r.peer_id);

    if (!peerIds.length) {
      setInbox([]);
      return;
    }

    const { data: peers, error: peersErr } = await supabase
      .from("profiles")
      .select("id,username,avatar_url")
      .in("id", peerIds);

    if (peersErr) {
      setMsg("❌ peers error: " + peersErr.message);
      return;
    }

    const map = new Map((peers || []).map((p) => [p.id, p]));
    setInbox(rows.map((r) => ({ ...r, peer: map.get(r.peer_id) })).filter((x) => x.peer));
  }

  useEffect(() => {
    if (!myId) return;
    loadInbox();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myId]);

  // ---------------- SEARCH ----------------
  async function doSearch() {
    setMsg("");
    if (!search.trim()) {
      setSearchRes([]);
      return;
    }

    const { data, error } = await supabase
      .from("profiles")
      .select("id,username,avatar_url")
      .ilike("username", `%${search.trim()}%`)
      .limit(20);

    if (error) {
      setMsg("❌ search error: " + error.message);
      return;
    }

    setSearchRes((data || []).filter((x) => x.id !== myId));
  }

  // ---------------- MESSAGES ----------------
  async function loadMessages(peerId) {
    if (!myId || !peerId) return;

    const { data, error } = await supabase
      .from("messages_with_seen")
      .select("*")
      .or(`and(sender_id.eq.${myId},receiver_id.eq.${peerId}),and(sender_id.eq.${peerId},receiver_id.eq.${myId})`)
      .order("created_at", { ascending: true })
      .limit(200);

    if (error) {
      setMsg("❌ load messages error: " + error.message);
      return;
    }

    setMessages(data || []);
  }

  // read yaz (duplicate problemini kəsir)
  async function markReadFromPeer(peerId) {
    if (!myId || !peerId) return;

    const { data: unreadMsgs, error: unreadErr } = await supabase
      .from("messages")
      .select("id")
      .eq("sender_id", peerId)
      .eq("receiver_id", myId)
      .order("created_at", { ascending: true })
      .limit(500);

    if (unreadErr) return;

    if (unreadMsgs?.length) {
      const rows = unreadMsgs.map((m) => ({ message_id: m.id, reader_id: myId }));

      const { error } = await supabase
        .from("message_reads")
        .upsert(rows, { onConflict: "message_id,reader_id", ignoreDuplicates: true });

      if (error) console.warn("markRead upsert error:", error.message);
    }
  }

  // ✅ block status check
  async function loadBlockStatus(peerId) {
    if (!myId || !peerId) return;

    const [iBlockedRes, theyBlockedRes] = await Promise.all([
      supabase.from("blocks").select("blocker_id").eq("blocker_id", myId).eq("blocked_id", peerId).maybeSingle(),
      supabase.from("blocks").select("blocker_id").eq("blocker_id", peerId).eq("blocked_id", myId).maybeSingle(),
    ]);

    if (iBlockedRes.error) console.warn("iBlocked error:", iBlockedRes.error.message);
    if (theyBlockedRes.error) console.warn("theyBlocked error:", theyBlockedRes.error.message);

    setIsBlocked(!!iBlockedRes.data);
    setBlockedMe(!!theyBlockedRes.data);
  }

  async function selectPeer(p) {
    setMsg("");
    setPeer(p);
    setMessages([]);

    await loadBlockStatus(p.id);
    await loadMessages(p.id);
    await markReadFromPeer(p.id);
    await loadInbox();
    await loadMessages(p.id); // ✓✓ dərhal görünsün
  }

  // ✅ BLOCK / UNBLOCK (UNBLOCK EDƏNDƏ CHAT GERİ GƏLİR)
  async function toggleBlock() {
    setMsg("");
    if (!peer?.id) return;

    if (isBlocked) {
      const { error } = await supabase.from("blocks").delete().eq("blocker_id", myId).eq("blocked_id", peer.id);
      if (error) return setMsg("❌ unblock error: " + error.message);

      await loadBlockStatus(peer.id);
      await loadInbox();
      await loadMessages(peer.id);

      setMsg("✅ Unblock edildi");
    } else {
      const { error } = await supabase.from("blocks").insert({ blocker_id: myId, blocked_id: peer.id });
      if (error) return setMsg("❌ block error: " + error.message);

      await loadBlockStatus(peer.id);
      await loadInbox();

      setMsg("✅ Block edildi");
    }
  }

  // ✅ REPORT USER (şikayət) — admin paneldə görəcəksən
  async function reportUser() {
    setMsg("");
    if (!peer?.id) return;

    const reason = prompt("Şikayət səbəbi yaz:");
    if (!reason || !reason.trim()) return;

    const { error } = await supabase.from("reports").insert({
      reporter_id: myId,
      reported_id: peer.id,
      reason: reason.trim(),
      // status default open olmalıdır (DB-də default yoxdursa, burda da verə bilərik)
      // status: "open",
    });

    if (error) return setMsg("❌ report error: " + error.message);
    setMsg("✅ Şikayət göndərildi");
  }

  // ✅ REPORT MESSAGE (mesajı şikayət et) — message_id varsa yazır, yoxdursa normal report edir
  async function reportMessage(m) {
    setMsg("");
    if (!m?.id) return;

    const reason = prompt("Bu mesajı niyə şikayət edirsən? (spam, təhqir, fırıldaq və s.)");
    if (!reason || !reason.trim()) return;

    // 1) Əvvəl message_id ilə yoxlayırıq (sütun yoxdursa error verəcək)
    let tryWithMessageId = await supabase.from("reports").insert({
      reporter_id: myId,
      reported_id: m.sender_id,
      message_id: m.id,
      reason: reason.trim(),
      // status: "open",
    });

    // 2) Əgər message_id sütunu yoxdursa, fallback — message_id olmadan yaz
    if (tryWithMessageId.error) {
      const msgText = String(tryWithMessageId.error.message || "");
      const looksLikeMissingColumn =
        msgText.toLowerCase().includes("column") && msgText.toLowerCase().includes("message_id");

      if (looksLikeMissingColumn) {
        const fallback = await supabase.from("reports").insert({
          reporter_id: myId,
          reported_id: m.sender_id,
          reason: `[MSG:${m.id}] ${reason.trim()}`,
          // status: "open",
        });

        if (fallback.error) return setMsg("❌ report error: " + fallback.error.message);
        return setMsg("✅ Mesaj şikayət olundu");
      }

      return setMsg("❌ report error: " + tryWithMessageId.error.message);
    }

    setMsg("✅ Mesaj şikayət olundu");
  }

  // ---------------- REALTIME: messages ----------------
  useEffect(() => {
    if (!myId) return;

    const channel = supabase
      .channel("rt-messages")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, (payload) => {
        const m = payload.new;

        const related = m.sender_id === myId || m.receiver_id === myId;
        if (!related) return;

        loadInbox();

        const isCurrentChat =
          (m.sender_id === myId && m.receiver_id === peer?.id) || (m.sender_id === peer?.id && m.receiver_id === myId);

        if (isCurrentChat) {
          const mWithSeen = { ...m, is_seen: false };

          setMessages((prev) => {
            if (prev.some((x) => x.id === mWithSeen.id)) return prev;
            return [...prev, mWithSeen];
          });

          if (m.receiver_id === myId && m.sender_id === peer?.id) {
            supabase
              .from("message_reads")
              .upsert([{ message_id: m.id, reader_id: myId }], {
                onConflict: "message_id,reader_id",
                ignoreDuplicates: true,
              })
              .then(() => {
                loadInbox();
                loadMessages(peer?.id);
              })
              .catch((e) => console.warn("rt read upsert error:", e?.message));
          }
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myId, peer?.id]);

  // ✅ REALTIME: message_reads (qarşı tərəf oxuyanda ✓✓)
  useEffect(() => {
    if (!myId || !peer?.id) return;

    const ch = supabase
      .channel("rt-reads")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "message_reads" }, (payload) => {
        const r = payload.new;
        if (r.reader_id !== peer.id) return;

        setMessages((prev) => prev.map((m) => (m.id === r.message_id ? { ...m, is_seen: true } : m)));
        loadInbox();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myId, peer?.id]);

  // ✅ REALTIME: blocks
  useEffect(() => {
    if (!myId) return;

    const ch = supabase
      .channel("rt-blocks")
      .on("postgres_changes", { event: "*", schema: "public", table: "blocks" }, (payload) => {
        const b = payload.new || payload.old;
        if (!b) return;

        const meInvolved = b.blocker_id === myId || b.blocked_id === myId;
        if (!meInvolved) return;

        loadInbox();
        if (peer?.id) loadBlockStatus(peer.id);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myId, peer?.id]);

  // ---------------- SEND ----------------
  async function sendMessage() {
    setMsg("");
    if (!peer?.id) return setMsg("❌ əvvəl user seç");

    // ✅ BLOCK rules
    if (isBlocked) return setMsg("⛔ Bu user bloklanıb. Unblock et ki yaza biləsən.");
    if (blockedMe) return setMsg("⛔ Qarşı tərəf səni bloklayıb.");

    if (!text.trim()) return;

    const content = text.trim();
    setText("");

    const temp = {
      id: "temp-" + Date.now(),
      sender_id: myId,
      receiver_id: peer.id,
      content,
      created_at: new Date().toISOString(),
      is_seen: false,
    };
    setMessages((prev) => [...prev, temp]);

    const { data, error } = await supabase
      .from("messages")
      .insert({ sender_id: myId, receiver_id: peer.id, content })
      .select("*")
      .single();

    if (error) {
      setMessages((prev) => prev.filter((m) => m.id !== temp.id));
      setMsg("❌ send error: " + error.message);
      return;
    }

    setMessages((prev) => prev.map((m) => (m.id === temp.id ? { ...data, is_seen: false } : m)));
    loadInbox();
  }

  const header = useMemo(() => (myProfile ? `@${myProfile.username}` : ""), [myProfile]);

  // ---------------- UI ----------------
  if (!session) {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", fontFamily: "system-ui" }}>
        <div style={{ width: 360, padding: 16, border: "1px solid #333", borderRadius: 12 }}>
          <div style={{ fontWeight: 800, fontSize: 20, marginBottom: 10 }}>FastChat 🔥</div>

          <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
            <button
              onClick={() => setMode("login")}
              style={{
                flex: 1,
                padding: 10,
                cursor: "pointer",
                borderRadius: 10,
                border: "1px solid #333",
                background: mode === "login" ? "#222" : "transparent",
                color: "white",
              }}
            >
              Login
            </button>
            <button
              onClick={() => setMode("register")}
              style={{
                flex: 1,
                padding: 10,
                cursor: "pointer",
                borderRadius: 10,
                border: "1px solid #333",
                background: mode === "register" ? "#222" : "transparent",
                color: "white",
              }}
            >
              Register
            </button>
          </div>

          <form onSubmit={handleAuth}>
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="email"
              style={{ width: "100%", padding: 10, marginBottom: 8 }}
            />
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              type="password"
              placeholder="password"
              style={{ width: "100%", padding: 10, marginBottom: 10 }}
            />
            <button type="submit" disabled={loading} style={{ width: "100%", padding: 10, cursor: "pointer" }}>
              {loading ? "..." : mode === "login" ? "Login" : "Create account"}
            </button>
          </form>

          {msg && <div style={{ marginTop: 10, fontSize: 13 }}>{msg}</div>}
        </div>
      </div>
    );
  }

  const inputDisabled = !peer || isBlocked || blockedMe;
  const inputPlaceholder = !peer
    ? "user seç..."
    : isBlocked
    ? "blokdadır (unblock et)..."
    : blockedMe
    ? "səni bloklayıb..."
    : "mesaj yaz...";

  return (
    <div style={{ minHeight: "100vh", display: "grid", gridTemplateColumns: "340px 1fr", fontFamily: "system-ui" }}>
      {/* LEFT */}
      <div style={{ borderRight: "1px solid #333", padding: 14 }}>
        <div style={{ fontWeight: 900, fontSize: 18, marginBottom: 8 }}>FastChat 🔥</div>
        <div style={{ fontSize: 12, opacity: 0.8, marginBottom: 12 }}>
          Sən: <b>{header || session.user.email}</b>
        </div>

        <button onClick={logout} style={{ width: "100%", padding: 10, cursor: "pointer", marginBottom: 12 }}>
          Logout
        </button>

        {/* INBOX */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <div style={{ fontWeight: 900 }}>Inbox</div>
          <button onClick={loadInbox} style={{ padding: "6px 10px", cursor: "pointer" }}>
            Refresh
          </button>
        </div>

        <div style={{ display: "grid", gap: 8, marginBottom: 16 }}>
          {inbox.length ? (
            inbox.map((c) => (
              <button
                key={c.peer_id}
                onClick={() => selectPeer(c.peer)}
                style={{
                  textAlign: "left",
                  padding: 10,
                  border: "1px solid #333",
                  borderRadius: 10,
                  cursor: "pointer",
                  background: peer?.id === c.peer_id ? "#222" : "transparent",
                  color: "white",
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <div style={{ overflow: "hidden" }}>
                  <div style={{ fontWeight: 700 }}>@{c.peer.username}</div>
                  <div
                    style={{
                      fontSize: 12,
                      opacity: 0.7,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {c.last_message || ""}
                  </div>
                </div>

                {c.unread_count > 0 && (
                  <div
                    style={{
                      minWidth: 26,
                      height: 26,
                      borderRadius: 999,
                      border: "1px solid #333",
                      display: "grid",
                      placeItems: "center",
                      fontSize: 12,
                      background: "#222",
                    }}
                  >
                    {c.unread_count}
                  </div>
                )}
              </button>
            ))
          ) : (
            <div style={{ fontSize: 12, opacity: 0.6 }}>Inbox boşdur</div>
          )}
        </div>

        {/* SEARCH */}
        <div style={{ fontWeight: 800, marginBottom: 8 }}>User search</div>
        <div style={{ display: "flex", gap: 8 }}>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="username yaz..." style={{ flex: 1, padding: 10 }} />
          <button onClick={doSearch} style={{ padding: "10px 12px", cursor: "pointer" }}>
            Axtar
          </button>
        </div>

        <div style={{ marginTop: 10, fontSize: 12, opacity: 0.8 }}>Tapılanlar:</div>
        <div style={{ marginTop: 8, display: "grid", gap: 8 }}>
          {searchRes.map((p) => (
            <button
              key={p.id}
              onClick={() => selectPeer(p)}
              style={{
                textAlign: "left",
                padding: 10,
                border: "1px solid #333",
                borderRadius: 10,
                cursor: "pointer",
                background: peer?.id === p.id ? "#222" : "transparent",
                color: "white",
              }}
            >
              @{p.username}
            </button>
          ))}
          {!searchRes.length && <div style={{ fontSize: 12, opacity: 0.6 }}>hələ axtarış yoxdur</div>}
        </div>

        {msg && <div style={{ marginTop: 12, fontSize: 13 }}>{msg}</div>}
      </div>

      {/* RIGHT */}
      <div style={{ padding: 14, display: "grid", gridTemplateRows: "auto 1fr auto", gap: 10 }}>
        <div style={{ borderBottom: "1px solid #333", paddingBottom: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
            <div style={{ fontWeight: 900, fontSize: 16 }}>{peer ? `Chat: @${peer.username}` : "User seç ki chat açılsın"}</div>

            {peer && (
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={reportUser} style={{ padding: "8px 12px", cursor: "pointer" }}>
                  Report
                </button>
                <button onClick={toggleBlock} style={{ padding: "8px 12px", cursor: "pointer" }}>
                  {isBlocked ? "Unblock" : "Block"}
                </button>
              </div>
            )}
          </div>

          {peer && blockedMe && <div style={{ marginTop: 6, fontSize: 12, opacity: 0.85 }}>⛔ Bu user səni bloklayıb.</div>}
          {peer && isBlocked && <div style={{ marginTop: 6, fontSize: 12, opacity: 0.85 }}>⛔ Sən bu user-i bloklamısan.</div>}
        </div>

        <div
          style={{
            border: "1px solid #333",
            borderRadius: 12,
            padding: 12,
            overflow: "auto",
            display: "grid",
            gap: 8,
            alignContent: "start",
          }}
        >
          {peer ? (
            messages.length ? (
              messages.map((m) => {
                const mine = m.sender_id === myId;
                return (
                  <div
                    key={m.id}
                    style={{
                      justifySelf: mine ? "end" : "start",
                      maxWidth: "70%",
                      padding: "10px 12px",
                      borderRadius: 12,
                      border: "1px solid #333",
                      background: mine ? "#222" : "transparent",
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                    }}
                  >
                    <div
                      style={{
                        fontSize: 12,
                        opacity: 0.7,
                        marginBottom: 4,
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 10,
                        alignItems: "center",
                      }}
                    >
                      <span>
                        {mine ? "Sən" : `@${peer.username}`} • {new Date(m.created_at).toLocaleString()}
                      </span>

                      <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
                        {mine && <span style={{ fontWeight: 900 }}>{m.is_seen ? "✓✓" : "✓"}</span>}

                        {!mine && (
                          <button
                            onClick={() => reportMessage(m)}
                            style={{
                              padding: "2px 8px",
                              fontSize: 12,
                              cursor: "pointer",
                              border: "1px solid #333",
                              borderRadius: 8,
                              background: "transparent",
                              color: "white",
                              opacity: 0.9,
                            }}
                          >
                            Report
                          </button>
                        )}
                      </span>
                    </div>

                    {m.content}
                  </div>
                );
              })
            ) : (
              <div style={{ opacity: 0.7 }}>hələ mesaj yoxdur</div>
            )
          ) : (
            <div style={{ opacity: 0.7 }}>soldan user seç</div>
          )}
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={inputPlaceholder}
            disabled={inputDisabled}
            style={{ flex: 1, padding: 12 }}
            onKeyDown={(e) => {
              if (e.key === "Enter") sendMessage();
            }}
          />
          <button onClick={sendMessage} disabled={inputDisabled} style={{ padding: "12px 16px", cursor: "pointer" }}>
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
