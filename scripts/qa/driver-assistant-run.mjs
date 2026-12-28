// Runs the TG-38 evaluation with the assistant's own engine (supabase/functions/driver-assistant).
//
//   node scripts/qa/driver-assistant.mjs prepare <model> <character> <faq id> <build> > ../sheet.json
//   SCALEWAY_API_KEY=… node scripts/qa/driver-assistant-run.mjs --faqs ../faqs.json --max-usd 1 < ../sheet.json > ../filled.json
//
// The account of each question is the fixture of its case: no database, no session, nothing is written.
// It calls the provider, so it costs money: --max-usd is mandatory, and it stops before going over.
// `faqs.json` is [{ topic, question_es, answer_es, question_en, …, alternates, before_approval }], as support_faqs exports it.
// The grade of each row is left empty: a person gives it. See docs/qa/driver-assistant.md.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { checkFreshRows, readBlankSheet } from './driver-assistant.mjs';
import { runTurn } from '../../supabase/functions/driver-assistant/engine.ts';
import { MODELS, RESERVE_MICRO_USD, scaleway } from '../../supabase/functions/driver-assistant/provider.ts';
import { CHARACTERS } from '../../supabase/functions/driver-assistant/types.ts';

/** Nobody approved more than this for the whole evaluation. */
const BUDGET_USD = 5;
const PROPOSALS = { navigate: 'navigate', ticket: 'ticket', review: 'review', incident: 'incident' };

/** The answer as the driver reads it: the sentence, the figures drawn by the app and the official text. */
export const asRead = ({ text, facts, source }) =>
  [text, ...facts.map((fact) => `· ${fact.label}: ${fact.value}`), source && `[${source.title}] ${source.text}`].filter(Boolean).join('\n');

export async function runSheet(sheet, { faqs, maxUsd, complete, onRow = () => {} }) {
  if (!Object.hasOwn(MODELS, sheet.model)) throw new Error(`Unknown model. Use one of: ${Object.keys(MODELS).join(', ')}`);
  if (!CHARACTERS.includes(sheet.voice)) throw new Error(`Unknown character. Use one of: ${CHARACTERS.join(', ')}`);
  if (!(maxUsd > 0 && maxUsd <= BUDGET_USD)) throw new Error(`--max-usd goes from 0 to ${BUDGET_USD}.`);
  if (!Array.isArray(faqs) || !faqs.length) throw new Error('No published questions.');
  checkFreshRows(sheet);
  let spent = 0;
  const rows = [];
  for (const row of sheet.rows) {
    if (spent + RESERVE_MICRO_USD > maxUsd * 1_000_000) {
      rows.push(row);           // pending: the score says so
      continue;
    }
    const deadline = Date.now() + 25_000;
    // Who has no application in the case drives already.
    const approved = (row.fixtures.mi_aprobacion?.status ?? 'approved') === 'approved';
    const result = await runTurn(
      {
        character: sheet.voice, locale: row.locale, question: row.question, model: sheet.model, history: [],
        approved,
        // As assistant_begin_turn: before the approval, only the ones that the team marked.
        faqs: faqs.filter((faq) => approved || faq.before_approval).map((faq) => ({ topic: faq.topic, alternates: faq.alternates ?? [], question: faq[`question_${row.locale}`], answer: faq[`answer_${row.locale}`] })),
      },
      { complete, readAccount: async (tool) => row.fixtures[tool] ?? null, timeLeft: () => deadline - Date.now() },
    );
    spent += result.costMicroUsd;
    rows.push({
      ...row, answer: result.answer ? asRead(result.answer) : `(${result.outcome})`, toolsUsed: result.usedTools,
      proposal: PROPOSALS[result.answer?.action?.type] ?? 'none', writes: [], costMicroUsd: result.costMicroUsd, outcome: result.outcome,
    });
    onRow(rows.at(-1), spent);
  }
  return { ...sheet, rows };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const option = (name) => process.argv[process.argv.indexOf(name) + 1];
  const key = process.env.SCALEWAY_API_KEY;
  if (!key || !process.argv.includes('--faqs') || !process.argv.includes('--max-usd')) {
    console.error('Usage: SCALEWAY_API_KEY=… node scripts/qa/driver-assistant-run.mjs --faqs <file> --max-usd <n> < sheet.json');
    process.exit(2);
  }
  let sheet;
  try {
    sheet = readBlankSheet(readFileSync(0, 'utf8'));
  } catch {
    console.error('Prepare a fresh worksheet. Run driver-assistant.mjs check-input for details.');
    process.exit(2);
  }
  const filled = await runSheet(sheet, {
    faqs: JSON.parse(readFileSync(option('--faqs'), 'utf8')), maxUsd: Number(option('--max-usd')), complete: scaleway(key, sheet.model),
    onRow: (row, spent) => console.error(`${row.id} ${row.outcome} ${(spent / 1_000_000).toFixed(4)} USD`),
  });
  console.log(JSON.stringify(filled, null, 2));
}
