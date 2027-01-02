-- Scaffold of the rehearsal of migration 00874 (TG-90): public.cms_content with the terms exactly as production
-- served them on 2027-01-01 (md5 of body_es/body_en: d617876b6b17f6be65219a6ea9b665e4/d3687c1fb3587b213feb1e0a68b9ca63, what 00788 left),
-- plus a control row the migration must not touch.
SET client_min_messages = warning;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN CREATE ROLE postgres NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END
$roles$;
GRANT CREATE, USAGE ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

SET ROLE postgres;
CREATE TABLE public.cms_content (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug       text NOT NULL UNIQUE,
  title_es   text NOT NULL,
  title_en   text NOT NULL,
  body_es    text NOT NULL,
  body_en    text NOT NULL,
  updated_at timestamptz DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.cms_content (slug, title_es, title_en, body_es, body_en, updated_at) VALUES ('terms', 'Términos y Condiciones de Servicio', 'Terms and Conditions of Service',
$body$Al usar TriciGo aceptas estos Términos y Condiciones. TriciGo es una plataforma operada por MACH DIGITAL TECH S.R.L. que conecta pasajeros con conductores independientes en Cuba; no somos una empresa de transporte, solo facilitamos la conexión.

Última actualización: 18 de diciembre de 2026

1. ACEPTACIÓN DE LOS TÉRMINOS
Al descargar, instalar o utilizar la aplicación TriciGo, aceptas estos Términos y Condiciones de Servicio. Si no estás de acuerdo, no utilices el servicio. TriciGo se reserva el derecho de modificar estos términos con previo aviso.

2. DESCRIPCIÓN DEL SERVICIO
TriciGo es una plataforma tecnológica que conecta pasajeros con conductores independientes de triciclos, motos y autos en Cuba. Dónde hay servicio en cada momento depende de los conductores activos; la app te lo indica. TriciGo no es una empresa de transporte; actúa como intermediario tecnológico facilitando la conexión entre usuarios y conductores.

3. ELEGIBILIDAD
Para usar TriciGo debes tener al menos 18 años, un número de teléfono móvil en el que recibas SMS y dar información verdadera al registrarte. Si eres conductor, además tienes que pasar la verificación de tus documentos y de tu vehículo.

4. CUENTAS DE USUARIO
Cada usuario debe crear una cuenta con un número de teléfono válido. Eres responsable de mantener la seguridad de tu cuenta y de todas las actividades realizadas bajo ella. No debes compartir tu cuenta con terceros. TriciGo puede suspender o cancelar cuentas que violen estos términos.

5. VIAJES
Antes de confirmar ves el precio del viaje. Depende de la distancia, el tiempo estimado, el tipo de vehículo y la hora del día. Con mal tiempo (lluvia fuerte, tormenta o frío extremo) puede llevar un recargo, y la app te lo muestra antes de pedir. Algunos lugares pueden tener una tarifa mínima; si es así, la app te la muestra antes de pedir. El precio que ves al pedir es el que pagas: solo se suman la espera, si el conductor espera más de los minutos gratis, y las paradas que agregues durante el viaje. TriciGo cobra una comisión al conductor por cada viaje completado.

6. PAGOS
Los pagos pueden realizarse en efectivo (CUP) o con créditos de viaje TriciCoin. Los créditos TriciCoin son crédito de viaje prepago, canjeable únicamente por servicios de transporte de TriciGo (consulta la sección «Naturaleza de los créditos TriciCoin»). Las tarifas se muestran en la moneda local (CUP).

7. NATURALEZA DE LOS CRÉDITOS TRICICOIN
Los créditos TriciCoin son saldo interno prepago, canjeable exclusivamente por servicios de transporte dentro de la plataforma TriciGo. No constituyen dinero, moneda, dinero electrónico (e-money) ni un instrumento de pago; no son convertibles a efectivo y no representan una cuenta de pago ni bancaria. Pueden enviarse como regalo a otra persona usuaria registrada de TriciGo mediante la función «Regalo», conservando su naturaleza de crédito de transporte de circuito cerrado: el saldo regalado solo puede usarse para pagar viajes dentro de la plataforma y no es canjeable por dinero. Los créditos se adquieren por adelantado y se consumen al pagar viajes.

8. USO ACEPTABLE DE LOS CRÉDITOS
Los créditos TriciCoin solo pueden utilizarse para pagar viajes dentro de la plataforma TriciGo. Cada recarga está sujeta a límites: un mínimo de 20 USD y un máximo de 500 USD por operación. Monitoreamos patrones de uso anómalos y nos reservamos el derecho de suspender una cuenta ante cualquier indicio de uso indebido o fraudulento de los créditos.

9. SEGURIDAD DE LOS PAGOS CON TARJETA
El procesamiento de pagos con tarjeta se realiza a través de un proveedor de pagos certificado bajo el estándar PCI-DSS Level 1. MACH DIGITAL TECH S.R.L. no almacena datos de tarjetas en sus sistemas; su entorno de pago califica como PCI-DSS SAQ-A.

10. IDENTIFICACIÓN DEL CARGO
Los cargos asociados a tus recargas aparecerán en el estado de cuenta de tu tarjeta con la descripción "TRICIGO MOBILITY RO".

11. CANCELACIONES
Puedes cancelar un viaje en cualquier momento antes de que termine, y cancelar nunca tiene costo en dinero. Si cancelas después de los primeros 2 minutos con un conductor asignado, tu calificación puede bajar: la primera cancelación así en 24 horas no cuenta. Antes de confirmar, la app te muestra cómo queda tu calificación. Si eres conductor y cancelas un viaje aceptado sin un motivo justificado, puedes dejar de recibir ofertas por un tiempo.

12. CÓDIGO DE CONDUCTA
Todos los usuarios deben:
- Tratar a conductores y pasajeros con respeto y cortesía
- Cumplir con todas las leyes y regulaciones locales aplicables
- No realizar actividades fraudulentas ni manipular el sistema de referidos o promociones
- No causar daños a los vehículos ni a las pertenencias de otros usuarios

13. LIMITACIÓN DE RESPONSABILIDAD
TriciGo facilita la conexión entre pasajeros y conductores pero no es responsable directo del transporte. No garantizamos la disponibilidad permanente del servicio. Nuestra responsabilidad se limita al monto pagado por el servicio en cuestión. No somos responsables de objetos perdidos, aunque facilitaremos la comunicación entre las partes.

14. PROPIEDAD INTELECTUAL
La aplicación TriciGo, su diseño, logotipo, nombre y contenido son propiedad de TriciGo. No puedes copiar, modificar, distribuir o crear obras derivadas sin autorización escrita.

15. TERMINACIÓN
TriciGo puede suspender o terminar tu acceso al servicio en cualquier momento si violas estos términos, realizas actividades fraudulentas o pones en riesgo la seguridad de otros usuarios. Puedes eliminar tu cuenta en cualquier momento desde la configuración de la app.

16. MODIFICACIONES AL SERVICIO
TriciGo puede modificar, suspender o discontinuar cualquier aspecto del servicio en cualquier momento. Te notificaremos sobre cambios significativos con antelación razonable.

17. LEY APLICABLE
Los presentes Términos y Condiciones se rigen e interpretan de conformidad con el derecho rumano. Cualquier disputa derivada del uso de la plataforma TriciGo se someterá a los tribunales competentes de Brașov, Rumanía, sin perjuicio del derecho del usuario consumidor a acudir a los tribunales del lugar de su domicilio habitual conforme a la normativa de protección al consumidor aplicable. Estos términos no afectan los derechos irrenunciables que correspondan al usuario según la legislación de su país de residencia. El servicio de transporte es prestado por conductores independientes y se ejecuta físicamente en Cuba, donde está sujeto a la normativa de transporte y circulación aplicable en Cuba. La relación contractual entre el usuario y MACH DIGITAL TECH S.R.L., incluidos la plataforma, los créditos TriciCoin y estos Términos, se rige por el derecho rumano conforme a lo indicado; la legislación cubana de transporte rige la prestación material del viaje, no la relación contractual con la plataforma.

18. CONTACTO
Para consultas sobre estos Términos y Condiciones: soporte@tricigo.com.$body$,
$body$By using TriciGo you agree to these Terms and Conditions. TriciGo is a platform operated by MACH DIGITAL TECH S.R.L. that connects passengers with independent drivers in Cuba; we are not a transportation company, we only facilitate the connection.

Last updated: December 18, 2026

1. ACCEPTANCE OF TERMS
By downloading, installing, or using the TriciGo application, you agree to these Terms and Conditions of Service. If you disagree, do not use the service. TriciGo reserves the right to modify these terms with prior notice.

2. SERVICE DESCRIPTION
TriciGo is a technology platform that connects passengers with independent drivers of triciclos, motorcycles, and cars in Cuba. Where there is service at any moment depends on the active drivers; the app shows you. TriciGo is not a transportation company; it acts as a technology intermediary facilitating connections between users and drivers.

3. ELIGIBILITY
To use TriciGo you must be at least 18 years old, have a mobile phone number where you receive SMS, and provide accurate information when registering. Drivers must also pass the verification of their documents and their vehicle.

4. USER ACCOUNTS
Each user must create an account with a valid phone number. You are responsible for maintaining the security of your account and all activities conducted under it. You must not share your account with third parties. TriciGo may suspend or cancel accounts that violate these terms.

5. RIDES
Before you confirm, you see the price of the ride. It depends on the distance, the estimated time, the vehicle type and the time of day. In bad weather (heavy rain, storm or extreme cold) it may include a surcharge, which the app shows you before you request. Some places may have a minimum fare; if so, the app shows it to you before you request. The price you see when you request is the price you pay: only waiting time, if the driver waits beyond the free minutes, and stops you add during the ride are added. TriciGo charges the driver a commission on each completed ride.

6. PAYMENTS
Payments can be made in cash (CUP) or with TriciCoin trip credits. TriciCoin credits are prepaid trip credit, redeemable solely for TriciGo transportation services (see the section «Nature of TriciCoin Credits»). Fares are displayed in local currency (CUP).

7. NATURE OF TRICICOIN CREDITS
TriciCoin credits are internal prepaid balance, redeemable exclusively for transportation services within the TriciGo platform. They do not constitute money, currency, electronic money (e-money), or a payment instrument; they are not convertible to cash and do not represent a payment or bank account. They may be sent as a gift to another registered TriciGo user via the «Gift» feature, retaining their closed-loop transport-credit nature: gifted balance can only be used to pay for rides within the platform and is not redeemable for money. Credits are purchased in advance and are consumed when paying for rides.

8. ACCEPTABLE USE OF CREDITS
TriciCoin credits may only be used to pay for rides within the TriciGo platform. Each top-up is subject to limits: a minimum of 20 USD and a maximum of 500 USD per transaction. We monitor anomalous usage patterns and reserve the right to suspend an account upon any indication of misuse or fraudulent use of credits.

9. CARD PAYMENT SECURITY
Card payment processing is carried out through a payment provider certified under the PCI-DSS Level 1 standard. MACH DIGITAL TECH S.R.L. does not store card data on its systems; its payment environment qualifies as PCI-DSS SAQ-A.

10. CHARGE IDENTIFICATION
Charges related to your top-ups will appear on your card statement with the description "TRICIGO MOBILITY RO".

11. CANCELLATIONS
You may cancel a ride at any time before it ends, and cancelling never costs money. If you cancel more than 2 minutes after a driver was assigned, your rating may go down; the first such cancellation in 24 hours does not count. Before you confirm, the app shows you what your rating will be. If you are a driver and cancel an accepted ride without a justified reason, you may stop receiving offers for a while.

12. CODE OF CONDUCT
All users must:
- Treat drivers and passengers with respect and courtesy
- Comply with all applicable local laws and regulations
- Not engage in fraudulent activities or manipulate the referral or promotions system
- Not cause damage to vehicles or other users' belongings

13. LIMITATION OF LIABILITY
TriciGo facilitates connections between passengers and drivers but is not directly responsible for transportation. We do not guarantee permanent service availability. Our liability is limited to the amount paid for the service in question. We are not responsible for lost items, although we will facilitate communication between parties.

14. INTELLECTUAL PROPERTY
The TriciGo application, its design, logo, name, and content are property of TriciGo. You may not copy, modify, distribute, or create derivative works without written authorization.

15. TERMINATION
TriciGo may suspend or terminate your access to the service at any time if you violate these terms, engage in fraudulent activities, or endanger other users' safety. You may delete your account at any time from the app settings.

16. SERVICE MODIFICATIONS
TriciGo may modify, suspend, or discontinue any aspect of the service at any time. We will notify you of significant changes with reasonable advance notice.

17. GOVERNING LAW
These Terms and Conditions are governed by and construed in accordance with Romanian law. Any dispute arising from the use of the TriciGo platform shall be submitted to the competent courts of Brașov, Romania, without prejudice to a consumer user's right to bring proceedings before the courts of their place of habitual residence under applicable consumer-protection law. These terms do not affect the mandatory rights granted to the user under the law of their country of residence. The transport service is provided by independent drivers and is physically carried out in Cuba, where it is subject to the transport and traffic regulations applicable in Cuba. The contractual relationship between the user and MACH DIGITAL TECH S.R.L., including the platform, TriciCoin credits, and these Terms, is governed by Romanian law as set out above; Cuban transport legislation governs the actual provision of the ride, not the contractual relationship with the platform.

18. CONTACT
For inquiries about these Terms and Conditions: soporte@tricigo.com.$body$,
'2026-12-19 06:11:51+00');
INSERT INTO public.cms_content (slug, title_es, title_en, body_es, body_en, updated_at) VALUES ('control', 'Control', 'Control',
'Última actualización: 18 de diciembre de 2026', 'Last updated: December 18, 2026', '2026-05-30 00:00:00+00');
RESET ROLE;
