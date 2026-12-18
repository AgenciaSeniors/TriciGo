| # | Case | List | Caller | Input | Expected | Observed | Requests (status, Content-Range) | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | U2 | users | admin | `{"search":"  N15+QA@EXAMPLE.INVALID  ","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 2 | U2 | users | admin | `{"search":"+qa@exam","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 3 | U2 | users | admin | `{"search":" MKT@EXAMPLE.INVALID ","role":"team"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass (Team tab, a marketing row by email) |
| 4 | U2 | users | super_admin | `{"search":"  N15+QA@EXAMPLE.INVALID  ","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 5 | U2 | users | super_admin | `{"search":"+qa@exam","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 6 | U2 | users | super_admin | `{"search":" MKT@EXAMPLE.INVALID ","role":"team"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass (Team tab, a marketing row by email) |
| 7 | U2 | users | marketing | `{"search":"  N15+QA@EXAMPLE.INVALID  ","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 8 | U2 | users | marketing | `{"search":"+qa@exam","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 9 | U2 | users | marketing | `{"search":" MKT@EXAMPLE.INVALID ","role":"team"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass (Team tab, a marketing row by email) |
| 10 | U2 | users | operator | `{"search":"  N15+QA@EXAMPLE.INVALID  ","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 11 | U2 | users | operator | `{"search":"+qa@exam","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 12 | U2 | users | operator | `{"search":" MKT@EXAMPLE.INVALID ","role":"team"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass (Team tab, a marketing row by email) |
| 13 | U2 | users | customerB | `{"search":"n15+qa@example.invalid","role":"all"}` | total 0, ids 0 | total 0, ids 0, more false | GET 200 */*; HEAD 200 */0 | pass (non-panel subject, another user's address) |
| 14 | U2 | users | customerA | `{"search":"n15+qa@example.invalid","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass (own row only (users_select_own)) |
| 15 | U3 | users | admin | `{"search":"@tricigo.app","role":"all"}` | total 0, ids 0 | total 0, ids 0, more false | GET 200 */*; HEAD 200 */0 | pass |
| 16 | U3 | users | admin | `{"search":" PHONE_55550100@TRICIGO.APP ","role":"all"}` | total 0, ids 0 | total 0, ids 0, more false | GET 200 */*; HEAD 200 */0 | pass |
| 17 | U3 | users | admin | `{"search":"phone_","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 18 | U3 | users | admin | `{"search":"Relleno Uno","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass (row email after panelUserRow: null) |
| 19 | T1 | users | admin | `{"search":"Pérez, Ana","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 20 | T1 | rides | admin | `{"search":"Pérez, Ana"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 21 | T1 | users | admin | `{"search":"el \"Flaco\"","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 22 | T1 | rides | admin | `{"search":"el \"Flaco\""}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 23 | T1 | users | admin | `{"search":"A%_,(\")","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 24 | T1 | rides | admin | `{"search":"A%_,(\")"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 25 | T1 | users | admin | `{"search":"C:\\Uno","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 26 | T1 | rides | admin | `{"search":"C:\\Uno"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 27 | T1 | users | admin | `{"search":"Hotel (Nacional)","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 28 | T1 | rides | admin | `{"search":"Hotel (Nacional)"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 29 | T1 | users | admin | `{"search":"a.b","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 30 | T1 | rides | admin | `{"search":"a.b"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 31 | T1 | users | admin | `{"search":"*","role":"all"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 32 | T1 | rides | admin | `{"search":"*"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 33 | T1 | users | admin | `{"search":"   ","role":"all"}` | total 1190 | total 1190, ids 20, more true | GET 200 0-20/*; HEAD 206 0-999/1190 | pass (whitespace: no text predicate) |
| 34 | T1 | rides | admin | `{"search":"   "}` | total 1194 | total 1194, ids 20, more true | GET 200 0-20/*; HEAD 206 0-999/1194 | pass (whitespace: no text predicate) |
| 35 | R1 | rides | admin | `{"search":"Luz"} {"sort":{"columnId":"created_at","direction":"desc"}}` | total 2, ids 2 | total 2, ids 2, more false | GET 200 0-1/*; HEAD 200 0-1/2 | pass |
| 36 | R1 | rides | admin | `{"search":"Sol"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 37 | R1 | rides | admin | `{"search":"+53 5555-0200"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 38 | R1 | rides | admin | `{"search":"Hotel, Nacional"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 39 | R1 | rides | admin | `{"search":"Plaza Vieja"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass (dropoff-only match) |
| 40 | R1 | rides | admin | `{"search":"sol@example.invalid"}` | total 0, ids 0 | total 0, ids 0, more false | GET 200 */*; HEAD 200 */0 | pass (driver email is not searched) |
| 41 | R1 | rides | marketing | `{"search":"Luz"}` | total 2, ids 2 | total 2, ids 2, more false | GET 200 0-1/*; HEAD 200 0-1/2 | pass |
| 42 | R1 | rides | operator | `{"search":"Luz"}` | total 2, ids 2 | total 2, ids 2, more false | GET 200 0-1/*; HEAD 200 0-1/2 | pass |
| 43 | R1 | rides | customerB | `{"search":"Luz"}` | total 0, ids 0 | total 0, ids 0, more false | GET 200 */*; HEAD 200 */0 | pass (non-panel subject) |
| 44 | R1 | rides | customerA | `{"search":"Luz"}` | total 0, ids 0 | total 0, ids 0, more false | GET 200 */*; HEAD 200 */0 | pass (non-panel subject, own ride) |
| 45 | R2 | rides | admin | `{"search":"55550100"}` | total 2, ids 2 | total 2, ids 2, more false | GET 200 0-1/*; HEAD 200 0-1/2 | pass |
| 46 | R2 | rides | admin | `{"search":"#55550100"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 47 | R2 | rides | admin | `{"search":" #F1A2B3C4 "}` | total 2, ids 2 | total 2, ids 2, more false | GET 200 0-1/*; HEAD 200 0-1/2 | pass |
| 48 | R3 | rides | admin | `{"paymentMethod":"mixed"}` | total 2 | total 2, ids 2, more false | GET 200 0-1/*; HEAD 200 0-1/2 | pass |
| 49 | R3 | rides | admin | `{"serviceType":"mensajeria"}` | total 3 | total 3, ids 3, more false | GET 200 0-2/*; HEAD 200 0-2/3 | pass |
| 50 | R3 | rides | admin | `{"serviceType":"mensajeria","paymentMethod":"mixed"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 51 | R3 | rides | admin | `{"serviceType":"moto_standard","rideMode":"cargo"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 52 | R3 | rides | admin | `{"serviceType":"mensajeria","paymentMethod":"mixed","search":"Zeta Unica"}` | total 0, ids 0 | total 0, ids 0, more false | GET 200 */*; HEAD 200 */0 | pass (two OR groups ANDed) |
| 53 | R3 | rides | admin | `{"paymentMethod":"mixed","search":"Zeta Unica"}` | total 1, ids 1 | total 1, ids 1, more false | GET 200 0-0/*; HEAD 200 0-0/1 | pass |
| 54 | R3 | rides | admin | `{"paymentMethods":["tropipay","stripe"]}` | total 2 | total 2, ids 2, more false | GET 200 0-1/*; HEAD 200 0-1/2 | pass (Tarjeta) |
| 55 | R4 | users | admin | `{"role":"all"}` | total 1190, ids 20 | total 1190, ids 20, more true | GET 200 0-20/*; HEAD 206 0-999/1190 | pass (unfiltered page 1: no match) |
| 56 | R4 | users | admin | `{"search":"Ronda","role":"all"}` | total 21, ids 20 | total 21, ids 20, more true | GET 200 0-20/*; HEAD 200 0-20/21 | pass |
| 57 | R4 | users | admin | `{"search":"Ronda","role":"all"} {"page":1}` | total 21, ids 1 | total 21, ids 1, more false | GET 200 20-20/*; HEAD 200 0-20/21 | pass |
| 58 | R4 | users | admin | `{"search":"Ronda","role":"all"} {"pageSize":50}` | total 21, ids 21 | total 21, ids 21, more false | GET 200 0-20/*; HEAD 200 0-20/21 | pass |
| 59 | R4 | users | admin | `{"search":"Ronda","role":"all"} {"pageSize":100}` | total 21, ids 21 | total 21, ids 21, more false | GET 200 0-20/*; HEAD 200 0-20/21 | pass |
| 60 | R4 | users | admin | `{"search":"Ronda","role":"all"} {"sort":{"columnId":"full_name","direction":"asc"}}` | total 21, ids 20 | total 21, ids 20, more true | GET 200 0-20/*; HEAD 200 0-20/21 | pass |
| 61 | R4 | users | admin | `{"search":"Ronda","role":"all"} {"sort":{"columnId":"full_name","direction":"desc"}}` | total 21, ids 20 | total 21, ids 20, more true | GET 200 0-20/*; HEAD 200 0-20/21 | pass |
| 62 | R4 | rides | admin | `{"status":"completed","cityId":"99999999-0000-4000-8000-000000000001","dateFrom":"2026-01-10","dateTo":"2026-01-10"}` | total 61, ids 20 | total 61, ids 20, more true | GET 200 0-20/*; HEAD 200 0-60/61 | pass (unfiltered page 1: no match) |
| 63 | R4 | rides | admin | `{"search":"Ronda","status":"completed","cityId":"99999999-0000-4000-8000-000000000001","dateFrom":"2026-01-10","dateTo":"2026-01-10"}` | total 21, ids 20 | total 21, ids 20, more true | GET 200 0-20/*; HEAD 200 0-20/21 | pass |
| 64 | R4 | rides | admin | `{"search":"Ronda","status":"completed","cityId":"99999999-0000-4000-8000-000000000001","dateFrom":"2026-01-10","dateTo":"2026-01-10"} {"page":1}` | total 21, ids 1 | total 21, ids 1, more false | GET 200 20-20/*; HEAD 200 0-20/21 | pass |
| 65 | R4 | rides | admin | `{"search":"Ronda","status":"completed","cityId":"99999999-0000-4000-8000-000000000001","dateFrom":"2026-01-10","dateTo":"2026-01-10"} {"pageSize":50}` | total 21, ids 21 | total 21, ids 21, more false | GET 200 0-20/*; HEAD 200 0-20/21 | pass |
| 66 | R4 | rides | admin | `{"search":"Ronda","status":"completed","cityId":"99999999-0000-4000-8000-000000000001","dateFrom":"2026-01-10","dateTo":"2026-01-10"} {"pageSize":100}` | total 21, ids 21 | total 21, ids 21, more false | GET 200 0-20/*; HEAD 200 0-20/21 | pass |
| 67 | R4 | rides | admin | `{"search":"Ronda","status":"completed","cityId":"99999999-0000-4000-8000-000000000001","dateFrom":"2026-01-10","dateTo":"2026-01-10"} {"sort":{"columnId":"estimated_fare_cup","direction":"desc"}}` | total 21, ids 20 | total 21, ids 20, more true | GET 200 0-20/*; HEAD 200 0-20/21 | pass |
| 68 | R4 | rides | admin | `{"search":"Ronda","status":"completed","cityId":"99999999-0000-4000-8000-000000000001","dateFrom":"2026-01-10","dateTo":"2026-01-10"} {"page":1,"sort":{"columnId":"estimated_fare_cup","direction":"desc"}}` | total 21, ids 1 | total 21, ids 1, more false | GET 200 20-20/*; HEAD 200 0-20/21 | pass |
| 69 | BROAD | users | admin | `{"search":"masa","role":"all"}` | total 1100 | total 1100, ids 20, more true | GET 200 0-20/*; HEAD 206 0-999/1100 | pass |
| 70 | BROAD | users | admin | `{"search":"masa","role":"all"} {"page":50}` | total 1100 | total 1100, ids 20, more true | GET 200 1000-1020/*; HEAD 206 0-999/1100 | pass (offset 1,000) |
| 71 | BROAD | users | admin | `{"search":"masa","role":"all"} {"page":10,"pageSize":100}` | total 1100 | total 1100, ids 100, more false | GET 200 1000-1099/*; HEAD 206 0-999/1100 | pass (offset 1,000, size 100) |
| 72 | BROAD | rides | admin | `{"search":"Masa Persona"}` | total 1100 | total 1100, ids 20, more true | GET 200 0-20/*; HEAD 206 0-999/1100 | pass |
| 73 | BROAD | rides | admin | `{"search":"Masa Persona"} {"page":10,"pageSize":100}` | total 1100 | total 1100, ids 100, more false | GET 200 1000-1099/*; HEAD 206 0-999/1100 | pass (offset 1,000, size 100) |
| 74 | BROAD | users | customerB | `{"search":"masa","role":"all"}` | total 0, ids 0 | total 0, ids 0, more false | GET 200 */*; HEAD 200 */0 | pass (non-panel subject) |
