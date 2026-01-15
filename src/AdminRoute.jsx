import { useEffect, useState } from "react";
import { supabase } from "./supabase.js";
import { Navigate } from "react-router-dom";

export default function AdminRoute({ children }) {
  const [loading, setLoading] = useState(true);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        setLoading(true);

        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;

        const session = data?.session;

        if (!session?.user?.id) {
          if (alive) {
            setOk(false);
            setLoading(false);
          }
          return;
        }

        const { data: profile, error: pErr } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", session.user.id)
          .single();

        if (alive) {
          setOk(!pErr && profile?.role === "admin");
          setLoading(false);
        }
      } catch (e) {
        console.error("AdminRoute error:", e);
        if (alive) {
          setOk(false);
          setLoading(false);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  if (loading) return <div style={{ padding: 16 }}>Yüklənir...</div>;
  if (!ok) return <Navigate to="/" replace />;
  return children;
}
