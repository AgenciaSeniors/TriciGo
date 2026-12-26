-- 00800: the questions and answers of the driver Help, edited from the panel (TG-38).
--
-- Driver Help showed three questions of the passenger app ("How do I request a ride?"), fixed in
-- the bundle. They now come from this table: one row per audience and topic, with the three
-- languages as columns, so a topic is published or withdrawn as a whole and a save is one UPDATE.
--
--   support_faqs                 RLS on. A signed-in person reads the published rows; an admin
--                                reads all. Clients have no INSERT, UPDATE or DELETE.
--   admin_support_faqs()         every row with who edited it, for the panel.
--   admin_save_support_faq(...)  the only writer: atomic, refuses a stale revision and leaves the
--                                change in admin_actions.
--   admin_support_faq_history()  every text a question has had and who wrote it. Bringing one back
--                                is one more save.
--
-- The three functions are for the whole team of the panel: admins, operators and marketing
-- (Eduardo, 2026-12-23).
--
-- before_approval says whether the assistant also uses the question with who is registering or
-- suspended, who cannot open most of the app. The team decides it next to the text, because nothing
-- else knows what a text that they change says. A new one is not, until somebody marks it.
--
-- The twelve seeds are published: approving this migration approves their texts. ON CONFLICT DO
-- NOTHING: running it again never overwrites an edit nor brings back a withdrawn topic.

CREATE TABLE IF NOT EXISTS public.support_faqs (
  audience    text NOT NULL DEFAULT 'driver',
  topic       text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 100,
  is_active   boolean NOT NULL DEFAULT false,
  question_es text NOT NULL DEFAULT '',
  answer_es   text NOT NULL DEFAULT '',
  question_en text NOT NULL DEFAULT '',
  answer_en   text NOT NULL DEFAULT '',
  question_pt text NOT NULL DEFAULT '',
  answer_pt   text NOT NULL DEFAULT '',
  alternates  text[] NOT NULL DEFAULT '{}',   -- other ways to ask it, in Spanish
  before_approval boolean NOT NULL DEFAULT false,
  revision    integer NOT NULL DEFAULT 1,
  updated_by  uuid,                           -- no foreign key: it outlives the account
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (audience, topic),
  CONSTRAINT support_faqs_audience_chk CHECK (audience IN ('driver')),
  CONSTRAINT support_faqs_topic_chk CHECK (topic ~ '^[a-z][a-z0-9_]{1,39}$'),
  CONSTRAINT support_faqs_length_chk CHECK (
    char_length(question_es) <= 160 AND char_length(question_en) <= 160 AND char_length(question_pt) <= 160
    AND char_length(answer_es) <= 900 AND char_length(answer_en) <= 900 AND char_length(answer_pt) <= 900
    AND cardinality(alternates) <= 8),
  -- The three languages are published together.
  CONSTRAINT support_faqs_complete_chk CHECK (NOT is_active OR (
    btrim(question_es) <> '' AND btrim(question_en) <> '' AND btrim(question_pt) <> ''
    AND btrim(answer_es) <> '' AND btrim(answer_en) <> '' AND btrim(answer_pt) <> ''))
);

ALTER TABLE public.support_faqs ENABLE ROW LEVEL SECURITY;

DO $policy$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = 'public.support_faqs'::regclass
                 AND polname = 'support_faqs_read') THEN
    CREATE POLICY support_faqs_read ON public.support_faqs FOR SELECT TO authenticated
      USING (is_active OR (SELECT public.is_admin()));
  END IF;
END
$policy$;

REVOKE ALL ON public.support_faqs FROM PUBLIC, anon, authenticated;
-- Not updated_by: a driver does not need to know who wrote the answer.
GRANT SELECT (audience, topic, sort_order, is_active, question_es, answer_es, question_en, answer_en,
              question_pt, answer_pt, alternates, revision, updated_at)
  ON public.support_faqs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.support_faqs TO service_role;

-- What the panel lists ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_support_faqs()
RETURNS TABLE (audience text, topic text, sort_order integer, is_active boolean,
               question_es text, answer_es text, question_en text, answer_en text,
               question_pt text, answer_pt text, alternates text[], before_approval boolean,
               revision integer, updated_at timestamptz, editor text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT (public.is_ops_staff() OR public.is_marketing()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT f.audience, f.topic, f.sort_order, f.is_active, f.question_es, f.answer_es, f.question_en,
         f.answer_en, f.question_pt, f.answer_pt, f.alternates, f.before_approval, f.revision, f.updated_at,
         NULLIF(btrim(u.full_name), '')
    FROM public.support_faqs f
    LEFT JOIN public.users u ON u.id = f.updated_by
   ORDER BY f.audience, f.sort_order, f.topic;
END
$function$;

-- The only writer -----------------------------------------------------------------------------
-- p_expected_revision is the revision the editor was looking at; 0 creates the topic. p_faq holds
-- the whole topic: question_es, answer_es, question_en, answer_en, question_pt, answer_pt,
-- alternates, sort_order, is_active and before_approval.
CREATE OR REPLACE FUNCTION public.admin_save_support_faq(
  p_audience text, p_topic text, p_expected_revision integer, p_faq jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  c_texts   CONSTANT text[] := ARRAY['question_es', 'answer_es', 'question_en', 'answer_en', 'question_pt', 'answer_pt'];
  v_old     public.support_faqs%ROWTYPE;
  v_new     public.support_faqs%ROWTYPE;
  v_key     text;
  v_missing text[] := '{}';
BEGIN
  IF NOT (public.is_ops_staff() OR public.is_marketing()) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_audience IS DISTINCT FROM 'driver' OR p_topic IS NULL OR p_topic !~ '^[a-z][a-z0-9_]{1,39}$' THEN
    RETURN jsonb_build_object('error', 'invalid_topic');
  END IF;
  IF p_expected_revision IS NULL OR p_expected_revision < 0
     OR p_faq IS NULL OR jsonb_typeof(p_faq) <> 'object'
     OR jsonb_typeof(p_faq -> 'is_active') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_faq -> 'before_approval') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_faq -> 'sort_order') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_faq -> 'alternates') IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('error', 'invalid_faq');
  END IF;
  IF (p_faq ->> 'sort_order') !~ '^[0-9]{1,4}$' THEN
    RETURN jsonb_build_object('error', 'invalid_faq', 'field', 'sort_order');
  END IF;
  FOREACH v_key IN ARRAY c_texts LOOP
    IF jsonb_typeof(p_faq -> v_key) IS DISTINCT FROM 'string'
       OR char_length(btrim(p_faq ->> v_key)) > (CASE WHEN v_key LIKE 'question%' THEN 160 ELSE 900 END) THEN
      RETURN jsonb_build_object('error', 'invalid_faq', 'field', v_key);
    END IF;
    IF btrim(p_faq ->> v_key) = '' THEN
      v_missing := v_missing || v_key;
    END IF;
  END LOOP;
  IF (p_faq ->> 'is_active')::boolean AND cardinality(v_missing) > 0 THEN
    RETURN jsonb_build_object('error', 'faq_incomplete', 'missing', to_jsonb(v_missing));
  END IF;
  SELECT COALESCE(array_agg(btrim(a.v) ORDER BY a.n), '{}') INTO v_new.alternates
    FROM jsonb_array_elements_text(p_faq -> 'alternates') WITH ORDINALITY AS a(v, n)
   WHERE btrim(a.v) <> '';
  IF cardinality(v_new.alternates) > 8
     OR EXISTS (SELECT 1 FROM unnest(v_new.alternates) AS x(v) WHERE char_length(x.v) > 160) THEN
    RETURN jsonb_build_object('error', 'invalid_faq', 'field', 'alternates');
  END IF;

  IF p_expected_revision = 0 THEN
    INSERT INTO public.support_faqs AS f (audience, topic, sort_order, is_active, question_es, answer_es,
        question_en, answer_en, question_pt, answer_pt, alternates, before_approval, updated_by)
    VALUES (p_audience, p_topic, (p_faq ->> 'sort_order')::integer, (p_faq ->> 'is_active')::boolean,
        btrim(p_faq ->> 'question_es'), btrim(p_faq ->> 'answer_es'), btrim(p_faq ->> 'question_en'),
        btrim(p_faq ->> 'answer_en'), btrim(p_faq ->> 'question_pt'), btrim(p_faq ->> 'answer_pt'),
        v_new.alternates, (p_faq ->> 'before_approval')::boolean, auth.uid())
    ON CONFLICT (audience, topic) DO NOTHING
    RETURNING f.* INTO v_new;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('error', 'faq_changed');
    END IF;
  ELSE
    SELECT * INTO v_old FROM public.support_faqs f
     WHERE f.audience = p_audience AND f.topic = p_topic FOR UPDATE;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('error', 'faq_not_found');
    END IF;
    IF v_old.revision <> p_expected_revision THEN
      RETURN jsonb_build_object('error', 'faq_changed', 'revision', v_old.revision);
    END IF;
    UPDATE public.support_faqs f
       SET sort_order = (p_faq ->> 'sort_order')::integer, is_active = (p_faq ->> 'is_active')::boolean,
           question_es = btrim(p_faq ->> 'question_es'), answer_es = btrim(p_faq ->> 'answer_es'),
           question_en = btrim(p_faq ->> 'question_en'), answer_en = btrim(p_faq ->> 'answer_en'),
           question_pt = btrim(p_faq ->> 'question_pt'), answer_pt = btrim(p_faq ->> 'answer_pt'),
           alternates = v_new.alternates, before_approval = (p_faq ->> 'before_approval')::boolean, revision = f.revision + 1, updated_by = auth.uid(), updated_at = now()
     WHERE f.audience = p_audience AND f.topic = p_topic
    RETURNING f.* INTO v_new;
  END IF;

  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values)
  VALUES (auth.uid(), 'save_support_faq', 'support_faq', p_audience || '/' || p_topic,
          CASE WHEN p_expected_revision = 0 THEN NULL ELSE to_jsonb(v_old) - 'updated_by' END,
          to_jsonb(v_new) - 'updated_by');
  RETURN jsonb_build_object('success', true, 'revision', v_new.revision);
END
$function$;

-- Every text a question has had ----------------------------------------------------------------
-- The newest first. It reads what each save left in admin_actions: the text it saved and, when that
-- one has no save of its own, the text it replaced: the one of this migration, with no author.
CREATE OR REPLACE FUNCTION public.admin_support_faq_history(p_audience text, p_topic text)
RETURNS TABLE (revision integer, is_active boolean, question_es text, answer_es text, question_en text,
               answer_en text, question_pt text, answer_pt text, alternates text[], before_approval boolean,
               saved_at timestamptz, editor text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
#variable_conflict use_column
BEGIN
  IF NOT (public.is_ops_staff() OR public.is_marketing()) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  WITH saves AS (
    SELECT a.admin_id, a.old_values, a.new_values
      FROM public.admin_actions a
     WHERE a.action = 'save_support_faq' AND a.target_type = 'support_faq'
       AND a.target_id = p_audience || '/' || p_topic
  ), texts AS (
    SELECT s.new_values AS faq, s.admin_id AS author FROM saves s
    UNION ALL
    SELECT s.old_values, NULL FROM saves s
     WHERE s.old_values IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM saves own WHERE own.new_values -> 'revision' = s.old_values -> 'revision')
  )
  SELECT f.revision, f.is_active, f.question_es, f.answer_es, f.question_en, f.answer_en, f.question_pt,
         f.answer_pt, f.alternates, f.before_approval, f.updated_at, NULLIF(btrim(u.full_name), '')
    FROM texts t
   CROSS JOIN LATERAL jsonb_populate_record(NULL::public.support_faqs, t.faq) f
    LEFT JOIN public.users u ON u.id = t.author
   ORDER BY f.revision DESC;
END
$function$;

REVOKE ALL ON FUNCTION public.admin_support_faqs() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_save_support_faq(text, text, integer, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_support_faq_history(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_support_faqs() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_save_support_faq(text, text, integer, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_support_faq_history(text, text) TO authenticated, service_role;

-- The first twelve ----------------------------------------------------------------------------
INSERT INTO public.support_faqs
  (audience, topic, sort_order, is_active, question_es, answer_es, question_en, answer_en, question_pt, answer_pt, alternates, before_approval)
VALUES
  ('driver', 'approval', 10, true,
   '¿Cómo sé si ya revisaron mi solicitud?',
   'Abre la app y revisa el estado de la solicitud. Si sigue en revisión, espera la decisión. Si aparece un rechazo, lee el motivo y corrige lo indicado. Para aclarar una duda, toca Contactar soporte.',
   'How can I check my application status?',
   'Open the app and check your application status. If the review is still in progress, wait for a decision. If your application was rejected, read the reason and correct the issue. Tap Contact support if you need help.',
   'Como vejo se já analisaram minha solicitação?',
   'Abra o app e confira o estado da solicitação. Se ainda estiver em análise, aguarde a decisão. Se foi recusada, leia o motivo e corrija o que foi indicado. Se tiver dúvidas, toque em Falar com o suporte.',
   ARRAY['Sigo esperando la aprobación'], true),
  ('driver', 'documents', 20, true,
   '¿Qué hago si me rechazan un documento?',
   'Lee el motivo del rechazo y toca Volver a subir documentos. Corrige el archivo indicado aunque diga Subido. Ese estado confirma que el archivo llegó. Si tienes dudas sobre qué presentar, toca Contactar soporte.',
   'What if a document is rejected?',
   'Read the reason for rejection and tap Upload documents again. Correct the file even if it says Uploaded. That status only confirms receipt. If you are unsure what to provide, tap Contact support.',
   'O que faço se recusarem um documento?',
   'Leia o motivo da recusa e toque em Enviar documentos novamente. Corrija o documento indicado, mesmo que ele apareça como enviado. Esse estado só confirma o recebimento do arquivo. Se tiver dúvidas sobre o que apresentar, toque em Falar com o suporte.',
   ARRAY['Corregir una foto del registro'], true),
  ('driver', 'dispatch', 30, true,
   '¿Cómo empiezo a recibir solicitudes?',
   'Revisa el vehículo seleccionado, comprueba tu conexión a internet y toca Conectarme. Permite el acceso a tu ubicación y espera a ver Estás en línea. La llegada de ofertas depende de los pedidos y de tu cercanía a la recogida.',
   'How do I start receiving ride requests?',
   'Check your selected vehicle and internet connection, then tap Go online. Allow location access and wait until you see You are online. Offers depend on demand and your distance from pickup.',
   'Como começo a receber solicitações de viagem?',
   'Confira o veículo selecionado e a conexão com a internet. Toque em Ficar online, permita o acesso à localização e aguarde a mensagem Você está online. As ofertas dependem da demanda e da distância até o embarque.',
   ARRAY['Quiero ponerme en línea'], false),
  ('driver', 'offers', 40, true,
   '¿Qué debo mirar antes de aceptar una oferta?',
   'Revisa el punto de recogida, la tarifa total y la forma de pago. Si ves la distancia hasta la recogida, es lo que te falta para llegar al pasajero. El recorrido con el pasajero empieza allí.',
   'What should I check before accepting an offer?',
   'Check the pickup point, total fare and payment method. If you see a distance to pickup, it tells you how far you are from the rider. The trip with the rider starts there.',
   'O que devo conferir antes de aceitar uma oferta?',
   'Confira o local de embarque, a tarifa total e a forma de pagamento. Se aparecer a distância até o embarque, ela indica quanto falta para chegar ao passageiro. A viagem com ele começa ali.',
   ARRAY['Distancia hasta la recogida'], false),
  ('driver', 'notifications', 50, true,
   '¿Qué reviso si no recibo avisos de viajes?',
   'Detente en un lugar seguro. Comprueba que estés en línea y tengas internet. Si la app avisa que las notificaciones están desactivadas, toca Abrir Ajustes y permite los avisos de TriciGo. Si el problema sigue, abre un ticket en Ayuda.',
   'What can I check if ride alerts are missing?',
   'Stop somewhere safe. Check that you are online and connected to the internet. If the app says notifications are off, tap Open Settings and allow TriciGo notifications. If the problem continues, open a ticket in Help.',
   'O que fazer se não recebo avisos de viagens?',
   'Pare em um local seguro. Confira se você está online e tem acesso à internet. Se o app avisar que as notificações estão desativadas, toque em Abrir Ajustes e permita os avisos de TriciGo. Se o problema continuar, abra um ticket em Ajuda.',
   ARRAY['Notificaciones de ofertas'], true),
  ('driver', 'topup', 60, true,
   '¿Cómo recargo mi saldo TriciCoin?',
   'Desde Cuba no se puede pagar con tarjeta. Un familiar en el exterior puede recargarte en tricigo.com/recargar con tu número de teléfono. Si estás fuera de Cuba, abre TriciCoin, toca Recargar, elige el monto y revisa el total antes de pagar. Si ves el cargo y no el saldo, abre un ticket en Ayuda y no escribas los datos de la tarjeta.',
   'How do I top up my TriciCoin balance?',
   'You cannot pay by card from Cuba. A relative abroad can top you up at tricigo.com/recargar with your phone number. If you are outside Cuba, open TriciCoin, tap Top up, choose the amount and check the total before you pay. If you see the charge but not the balance, open a ticket in Help and do not write your card details.',
   'Como recarrego meu saldo TriciCoin?',
   'De Cuba não é possível pagar com cartão. Um familiar no exterior pode recarregar para você em tricigo.com/recargar com o seu número de telefone. Se você está fora de Cuba, abra TriciCoin, toque em Recarregar, escolha o valor e confira o total antes de pagar. Se aparecer a cobrança e não o saldo, abra um ticket em Ajuda e não escreva os dados do cartão.',
   ARRAY['Quiero añadir saldo'], true),
  ('driver', 'payment', 70, true,
   '¿Por qué aparece una comisión si cobré en efectivo?',
   'Aunque recibas el efectivo del pasajero, la comisión del viaje puede descontarse de TriciCoin. Busca el movimiento por fecha e importe en Transacciones. Si no reconoces el cargo, abre un ticket en Ayuda para que lo revise el equipo.',
   'Why is there a commission when the rider paid cash?',
   'Even if the rider pays you in cash, the trip commission may be deducted from TriciCoin. Find the entry by date and amount in Transactions. If you do not recognize the charge, open a ticket in Help for the team to review.',
   'Por que aparece uma comissão se recebi em dinheiro?',
   'Mesmo que o passageiro pague em dinheiro, a comissão da viagem pode ser descontada de TriciCoin. Procure a transação pela data e pelo valor. Se não reconhecer a cobrança, abra um ticket em Ajuda para a equipe analisar.',
   ARRAY['Cobro en mano y descuento en la billetera'], true),
  ('driver', 'pricing', 80, true,
   '¿De qué depende la tarifa que veo en la oferta?',
   'La tarifa depende del vehículo, la distancia, la duración estimada y la hora del día en Cuba: hay un precio para cada franja horaria. Puede subir por las paradas, según cuánto te desvíen, y por el mal tiempo. Cada vehículo tiene una tarifa mínima; en Auto y Confort es mayor si llevas un pasajero al aeropuerto José Martí o lo recoges allí. En la recogida la espera tiene unos minutos gratis; después se cobra cada minuto completo, hasta un máximo. Revisa la tarifa total antes de aceptar; en Ganancias puedes comprobar cuánto te queda después de la comisión.',
   'What affects the fare on an offer?',
   'The fare depends on the vehicle, distance, estimated duration and time of day in Cuba: each time band has its own price. Stops can raise it, depending on how far they take you out of the way, and so can bad weather. Each vehicle has a minimum fare; in Car and Comfort it is higher if you take a rider to José Martí airport or pick one up there. Waiting at the pickup has a few free minutes; after that, each full minute is charged, up to a limit. Check the total fare before accepting; open Earnings to see what you keep after commission.',
   'O que influencia a tarifa da oferta?',
   'A tarifa depende do veículo, da distância, da duração estimada e da hora do dia em Cuba: cada faixa de horário tem o seu preço. Ela pode subir com as paradas, conforme o desvio, e com o mau tempo. Cada veículo tem uma tarifa mínima; em Carro e Confort ela é maior se você leva um passageiro ao aeroporto José Martí ou o busca lá. No embarque, a espera tem alguns minutos grátis; depois, cada minuto completo é cobrado, até um limite. Confira o total antes de aceitar; em Ganhos, veja quanto sobra após a comissão.',
   ARRAY['Precio de madrugada o con lluvia', 'Si me pagan la espera, las paradas o ir al aeropuerto'], true),
  ('driver', 'credits', 90, true,
   '¿Cómo compruebo si recibí un bono por invitar a otro conductor?',
   'Abre Referidos en tu perfil y revisa Mis referidos. Si la invitación sigue pendiente, todavía no cuentes con ese bono. El importe acreditado aparece en las transacciones de TriciCoin. Si falta dinero, abre un ticket en Ayuda.',
   'How do I check whether I received a referral bonus?',
   'Open Referrals in your profile and check My referrals. If the invitation is still pending, do not count on the bonus yet. Check your TriciCoin transactions for the credited amount. If money is missing, open a ticket in Help.',
   'Como confiro se recebi o bônus por indicar outro motorista?',
   'Abra Indicações no perfil e confira Minhas indicações. Se o convite estiver pendente, ainda não conte com o bônus. Confira o crédito nas transações de TriciCoin. Se faltar dinheiro, abra um ticket em Ajuda.',
   ARRAY['Bono de referido pendiente'], false),
  ('driver', 'vehicles', 100, true,
   '¿Cómo puedo cambiar de vehículo para trabajar?',
   'Puedes registrar varios vehículos. Cada uno se revisa por separado. Termina tu viaje y desconéctate. En Perfil, abre Mis vehículos y toca Trabajar con este en el vehículo aprobado que vas a usar. Al cambiar, las ofertas pendientes vencen.',
   'How do I switch the vehicle I drive?',
   'You can register multiple vehicles. Each is reviewed separately. Finish your trip and go offline. Open My vehicles in your profile and tap Work with this one on the approved vehicle you want to use. Pending offers expire when you switch.',
   'Como troco de veículo para trabalhar?',
   'Você pode cadastrar vários veículos. Cada um passa por uma análise separada. Termine a viagem e fique offline. Em Perfil, abra Meus veículos e toque em Trabalhar com este no veículo aprovado que deseja usar. As ofertas pendentes expiram com a troca.',
   ARRAY['Elegir otra moto o auto'], true),
  ('driver', 'deliveries', 110, true,
   '¿Dónde configuro los envíos de mi vehículo?',
   'Abre Mis vehículos en tu perfil y toca Carga en el vehículo que vas a usar. Indica el peso máximo y al menos una categoría. Toca Guardar configuración para habilitar los envíos. Antes de aceptar un envío, comprueba los datos del paquete en la oferta.',
   'Where do I set up deliveries for my vehicle?',
   'Open My vehicles in your profile and tap Cargo on the vehicle you plan to use. Enter the maximum weight and at least one category. Tap Save settings to enable deliveries. Before accepting a delivery, review the package details on the offer.',
   'Onde configuro as entregas do meu veículo?',
   'Abra Meus veículos no perfil e toque em Carga no veículo que pretende usar. Informe o peso máximo e pelo menos uma categoria. Toque em Salvar configuração para habilitar entregas. Antes de aceitar uma entrega, confira os dados do pacote na oferta.',
   ARRAY['Aceptar paquetes'], false),
  ('driver', 'coverage', 120, true,
   '¿Abrir la app significa que hay viajes en mi zona?',
   'La demanda varía según la zona y la hora. Comprueba que estés en línea. Para consultar la cobertura de tu municipio, abre un ticket en Ayuda.',
   'Does opening the app mean there are rides in my area?',
   'Demand varies by location and time of day. Check that you are online. To ask about coverage in your area, open a ticket in Help.',
   'Abrir o app significa que há viagens na minha região?',
   'A demanda varia conforme o local e o horário. Confira se você está online. Para consultar a cobertura no seu município, abra um ticket em Ajuda.',
   ARRAY['Disponibilidad en mi municipio'], true)
ON CONFLICT (audience, topic) DO NOTHING;

-- Checks --------------------------------------------------------------------------------------
DO $check$
DECLARE
  v_role text;
  v_priv text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.support_faqs'::regclass) THEN
    RAISE EXCEPTION '00800: support_faqs has no RLS';
  END IF;
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'] LOOP
      IF has_table_privilege(v_role, 'public.support_faqs', v_priv)
         OR (v_priv IN ('INSERT', 'UPDATE') AND has_any_column_privilege(v_role, 'public.support_faqs', v_priv)) THEN
        RAISE EXCEPTION '00800: % can % support_faqs', v_role, v_priv;
      END IF;
    END LOOP;
  END LOOP;
  IF has_any_column_privilege('anon', 'public.support_faqs', 'SELECT')
     OR has_column_privilege('authenticated', 'public.support_faqs', 'updated_by', 'SELECT') THEN
    RAISE EXCEPTION '00800: support_faqs shows more than it should';
  END IF;
  IF has_function_privilege('anon', 'public.admin_support_faqs()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_save_support_faq(text, text, integer, jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_support_faq_history(text, text)', 'EXECUTE') THEN
    RAISE EXCEPTION '00800: anon can call the panel functions';
  END IF;
  IF (SELECT count(*) FROM pg_policy WHERE polrelid = 'public.support_faqs'::regclass) <> 1 THEN
    RAISE EXCEPTION '00800: support_faqs has a policy that this migration did not create';
  END IF;
END
$check$;
