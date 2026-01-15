import { supabase } from "./supabase.js";

export async function reportMessage({ reportedUserId, messageId, reason }) {
  const { data: sess } = await supabase.auth.getSession();
  const session = sess?.session;
  if (!session?.user?.id) throw new Error("No session");

  const reporterId = session.user.id;

  const { error } = await supabase.from("reports").insert([
    {
      reporter_id: reporterId,
      reported_user_id: reportedUserId,
      message_id: messageId,
      reason,
    },
  ]);

  if (error) throw error;
}
