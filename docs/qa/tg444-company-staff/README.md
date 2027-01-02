# TG-444 · The staff of a company

Each sheet shows a state before (`claude/web-account-pages` at `ce94a9a0`) and
after, in the light and dark theme, with the same made-up company, "Panadería
El Trigal". `-360` is a phone, `-1366` a laptop. A long list keeps its top and
its bottom, with `· · ·` for what is left out.

| Sheet | State |
| --- | --- |
| `empleados` | /profile/corporate for who manages the company, with 21 people: the title counts them and shows 20 |
| `empleados-ver-mas` | "Ver más empleados" when the server does not answer, and when it does. New, so there is no before |
| `empleado` | /profile/corporate for somebody with the role `employee`: without the monthly budget, and with their own row |
| `panel-empleados` | /businesses/[id] in the panel, with 51 people: it said 50 |
| `panel-empleados-2` | The second page of that list. New, so there is no before |
| `panel-fallo` | The panel when only the staff cannot be read. Before, the whole page said "Empresa no encontrada" |

## How they were taken

Production builds of both commits (`next build`, standalone server) in Chromium,
with every request to Supabase answered by a made-up server on the same machine.
At 360 and 1366 px, in both themes, no view was wider than the screen and none
left an uncaught error.

In `empleado`, the before says "No pudimos cargar los empleados" because the made-up
server refuses `users(...)` inside `corporate_employees`, as PostgREST documents
when a table has two keys to the same one (`PGRST201`: `user_id` and `added_by`).
That was not measured against the real server.
