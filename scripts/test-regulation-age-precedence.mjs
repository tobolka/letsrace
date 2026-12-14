import { PGlite } from "../tmp/pipeline-db-test/node_modules/@electric-sql/pglite/dist/index.js";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const db = new PGlite();
await db.exec(`create role anon; create role authenticated;
  create table public.events(id int primary key, age_categories text[], age_confidence text, audience text);
  create table public.event_facts(event_id int, field text, value jsonb, previous jsonb, method text, status text default 'active', created_at timestamptz default clock_timestamp());`);
await db.exec(await readFile("supabase/migrations/20261214090000_regulation_ages_outrank.sql", "utf8"));
await db.exec(`insert into events values (1,'{junior,elite}','explicit','adults'), (2,'{elite}','default','adults');
  insert into event_facts(event_id,field,value,method) values (1,'age_categories','["junior","elite"]','regulation_categories');`);
const change = async (id, method) => {
  await db.exec(`update events set age_categories='{u7,elite}' where id=${id};`);
  await db.query(`insert into event_facts(event_id,field,value,previous,method) values ($1,'age_categories','["u7","elite"]',$2,$3)`,
    [id, id === 1 ? '["junior","elite"]' : '["elite"]', method]);
  return (await db.query(`select age_categories from events where id=${id}`)).rows[0].age_categories;
};
assert.deepEqual(await change(1, "previous_edition"), ["junior", "elite"], "another source is undone");
assert.deepEqual(await change(1, "llm"), ["junior", "elite"]);
assert.equal((await db.query(`select count(*)::int n from event_facts where status='rejected'`)).rows[0].n, 2);
assert.deepEqual(await change(2, "previous_edition"), ["u7", "elite"], "a race without read regulations takes it");
assert.deepEqual(await change(1, "regulation_categories"), ["u7", "elite"], "a newer reading of regulations passes");
await db.exec(`update events set age_categories='{junior,elite}' where id=1;`);
assert.deepEqual(await change(1, "manual"), ["u7", "elite"], "a person's correction passes");
console.log("regulation age precedence: ok");
