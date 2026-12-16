// Deadline reminders for saved postings: once when 7 days or fewer remain, and
// once more on the last day (1 day or fewer). Sent from 09:00 Tehran time.
import { type DigestItem, type SendFn, formatItem, tehranClock } from "./digest";
import { fa } from "./i18n/fa";
import { daysBetween } from "./match";

const REMINDER_HOUR_TEHRAN = 9;

interface Row extends DigestItem {
  id: number;
  chat_id: number;
  reminded_7: number;
  reminded_1: number;
}

export async function sendReminders(
  db: D1Database,
  send: SendFn,
  now: Date,
  budget: number,
): Promise<{ messages: number; blocked: number[] }> {
  if (budget <= 0 || tehranClock(now).hour < REMINDER_HOUR_TEHRAN) return { messages: 0, blocked: [] };
  const today = now.toISOString().slice(0, 10);
  const weekAhead = new Date(now.getTime() + 7 * 86_400_000).toISOString().slice(0, 10);
  const dayAhead = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);

  const { results } = await db
    .prepare(
      `SELECT s.chat_id, s.reminded_7, s.reminded_1, p.id, p.url, p.title, p.institution, p.country,
              p.countries, p.level, p.funded, p.deadline
       FROM saved s JOIN postings p ON p.id = s.posting_id JOIN users u ON u.chat_id = s.chat_id
       WHERE u.paused = 0 AND p.deadline IS NOT NULL AND p.deadline >= ?1 AND p.deadline <= ?2
         AND (s.reminded_7 = 0 OR (p.deadline <= ?3 AND s.reminded_1 = 0))
       ORDER BY s.chat_id, p.deadline`,
    )
    .bind(today, weekAhead, dayAhead)
    .all<Row>();

  const byUser = new Map<number, Row[]>();
  for (const r of results) byUser.set(r.chat_id, [...(byUser.get(r.chat_id) ?? []), r]);

  let messages = 0;
  const blocked: number[] = [];
  const done: { chat: number; id: number; last: boolean }[] = [];
  for (const [chatId, rows] of byUser) {
    if (messages >= budget) break;
    const items = rows.slice(0, 8);
    const text = [fa.reminders.title, ...items.map((it, i) => formatItem(it, i + 1, today)), fa.reminders.footer].join(
      "\n\n",
    );
    try {
      await send(chatId, text);
      messages++;
    } catch (e) {
      if ((e as { error_code?: number }).error_code === 403) blocked.push(chatId);
      continue;
    }
    for (const r of items) done.push({ chat: chatId, id: r.id, last: daysBetween(today, r.deadline!) <= 1 });
  }

  if (done.length) {
    await db
      .prepare(
        `UPDATE saved SET reminded_7 = 1,
           reminded_1 = CASE WHEN EXISTS (SELECT 1 FROM json_each(?1) j
                                          WHERE j.value->>'$.chat' = saved.chat_id
                                            AND j.value->>'$.id' = saved.posting_id
                                            AND j.value->>'$.last' = 1) THEN 1 ELSE reminded_1 END
         WHERE EXISTS (SELECT 1 FROM json_each(?1) j
                       WHERE j.value->>'$.chat' = saved.chat_id AND j.value->>'$.id' = saved.posting_id)`,
      )
      .bind(JSON.stringify(done.map((d) => ({ ...d, last: d.last ? 1 : 0 }))))
      .run();
  }
  return { messages, blocked };
}
