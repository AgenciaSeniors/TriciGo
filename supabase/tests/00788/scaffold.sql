-- Scaffold of the rehearsal of migration 00788 (TG-128): public.cms_content with the terms and privacy
-- rows exactly as production served them on 2026-12-18 (md5 of body_es/body_en: terms 977d4e1d.../e8c77659...,
-- privacy aac2efeb.../c2b9182d...), plus a control row the migration must not touch.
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
INSERT INTO public.cms_content (slug, title_es, title_en, body_es, body_en, updated_at) VALUES ('terms', 'Términos y Condiciones', 'Terms and Conditions',
$body$Al usar TriciGo aceptas estos Términos y Condiciones. TriciGo es una plataforma operada por MACH DIGITAL TECH S.R.L. que conecta pasajeros con conductores independientes en Cuba; no somos una empresa de transporte, solo facilitamos la conexión.

Última actualización: 30 de mayo de 2026

1. ACEPTACIÓN DE LOS TÉRMINOS
Al descargar, instalar o utilizar la aplicación TriciGo, aceptas estos Términos y Condiciones de Servicio. Si no estás de acuerdo, no utilices el servicio. TriciGo se reserva el derecho de modificar estos términos con previo aviso.

2. DESCRIPCIÓN DEL SERVICIO
TriciGo es una plataforma tecnológica que conecta pasajeros con conductores independientes de triciclos, motos y autos en Cuba. TriciGo no es una empresa de transporte; actúa como intermediario tecnológico facilitando la conexión entre usuarios y conductores.

3. ELEGIBILIDAD
Para usar TriciGo debes tener al menos 18 años de edad, poseer un número de teléfono móvil válido en Cuba, y proporcionar información veraz al registrarte. Los conductores deben cumplir requisitos adicionales de documentación y verificación.

4. CUENTAS DE USUARIO
Cada usuario debe crear una cuenta con un número de teléfono válido. Eres responsable de mantener la seguridad de tu cuenta y de todas las actividades realizadas bajo ella. No debes compartir tu cuenta con terceros. TriciGo puede suspender o cancelar cuentas que violen estos términos.

5. VIAJES
Al solicitar un viaje, recibirás una estimación de tarifa que puede variar según la distancia real, el tiempo y las condiciones de demanda (tarifa dinámica). La tarifa final es la acordada entre pasajero y conductor. TriciGo cobra una comisión de servicio sobre cada viaje completado.

6. PAGOS
Los pagos pueden realizarse en efectivo (CUP) o con créditos de viaje TriciCoin. Los créditos TriciCoin son crédito de viaje prepago, canjeable únicamente por servicios de transporte de TriciGo — ver la sección «Naturaleza de los créditos TriciCoin». Las tarifas se muestran en la moneda local (CUP).

7. NATURALEZA DE LOS CRÉDITOS TRICICOIN
Los créditos TriciCoin son saldo interno prepago, canjeable exclusivamente por servicios de transporte dentro de la plataforma TriciGo. No constituyen dinero, moneda, dinero electrónico (e-money) ni un instrumento de pago; no son convertibles a efectivo y no representan una cuenta de pago ni bancaria. Pueden enviarse como regalo a otra persona usuaria registrada de TriciGo mediante la función «Regalo», conservando su naturaleza de crédito de transporte de circuito cerrado: el saldo regalado solo puede usarse para pagar viajes dentro de la plataforma y no es canjeable por dinero. Los créditos se adquieren por adelantado y se consumen al pagar viajes.

8. USO ACEPTABLE DE LOS CRÉDITOS
Los créditos TriciCoin solo pueden utilizarse para pagar viajes dentro de la plataforma TriciGo. Cada recarga está sujeta a límites: un mínimo de 20 USD y un máximo de 500 USD por operación. Monitoreamos patrones de uso anómalos y nos reservamos el derecho de suspender una cuenta ante cualquier indicio de uso indebido o fraudulento de los créditos.

9. SEGURIDAD DE LOS PAGOS CON TARJETA
El procesamiento de pagos con tarjeta se realiza a través de un proveedor de pagos certificado bajo el estándar PCI-DSS Level 1. MACH DIGITAL TECH S.R.L. no almacena datos de tarjetas en sus sistemas; su entorno de pago califica como PCI-DSS SAQ-A.

10. IDENTIFICACIÓN DEL CARGO
Los cargos asociados a tus recargas aparecerán en el estado de cuenta de tu tarjeta con la descripción "TRICIGO MOBILITY RO".

11. CANCELACIONES
Puedes cancelar un viaje antes de que el conductor llegue al punto de recogida. Cancelaciones frecuentes o tardías pueden resultar en restricciones temporales de tu cuenta. Los conductores también pueden cancelar viajes bajo circunstancias justificadas.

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
Los presentes Términos y Condiciones se rigen e interpretan de conformidad con el derecho rumano. Cualquier disputa derivada del uso de la plataforma TriciGo se someterá a los tribunales competentes de Brașov, Rumanía, sin perjuicio del derecho del usuario consumidor a acudir a los tribunales del lugar de su domicilio habitual conforme a la normativa de protección al consumidor aplicable. Estos términos no afectan los derechos irrenunciables que correspondan al usuario según la legislación de su país de residencia. El servicio de transporte es prestado por conductores independientes y se ejecuta físicamente en Cuba, donde está sujeto a la normativa de transporte y circulación aplicable en Cuba. La relación contractual entre el usuario y MACH DIGITAL TECH S.R.L. —incluidos la plataforma, los créditos TriciCoin y estos Términos— se rige por el derecho rumano conforme a lo indicado; la legislación cubana de transporte rige la prestación material del viaje, no la relación contractual con la plataforma.

18. CONTACTO
Para consultas sobre estos Términos y Condiciones: soporte@tricigo.com.$body$,
$body$By using TriciGo you agree to these Terms and Conditions. TriciGo is a platform operated by MACH DIGITAL TECH S.R.L. that connects passengers with independent drivers in Cuba; we are not a transportation company, we only facilitate the connection.

Last updated: May 30, 2026

1. ACCEPTANCE OF TERMS
By downloading, installing, or using the TriciGo application, you agree to these Terms and Conditions of Service. If you disagree, do not use the service. TriciGo reserves the right to modify these terms with prior notice.

2. SERVICE DESCRIPTION
TriciGo is a technology platform that connects passengers with independent drivers of triciclos, motorcycles, and cars in Cuba. TriciGo is not a transportation company; it acts as a technology intermediary facilitating connections between users and drivers.

3. ELIGIBILITY
To use TriciGo you must be at least 18 years old, have a valid mobile phone number in Cuba, and provide accurate information when registering. Drivers must meet additional documentation and verification requirements.

4. USER ACCOUNTS
Each user must create an account with a valid phone number. You are responsible for maintaining the security of your account and all activities conducted under it. You must not share your account with third parties. TriciGo may suspend or cancel accounts that violate these terms.

5. RIDES
When requesting a ride, you will receive a fare estimate that may vary based on actual distance, time, and demand conditions (surge pricing). The final fare is agreed upon between passenger and driver. TriciGo charges a service commission on each completed ride.

6. PAYMENTS
Payments can be made in cash (CUP) or with TriciCoin trip credits. TriciCoin credits are prepaid trip credit, redeemable solely for TriciGo transportation services — see the section «Nature of TriciCoin Credits». Fares are displayed in local currency (CUP).

7. NATURE OF TRICICOIN CREDITS
TriciCoin credits are internal prepaid balance, redeemable exclusively for transportation services within the TriciGo platform. They do not constitute money, currency, electronic money (e-money), or a payment instrument; they are not convertible to cash and do not represent a payment or bank account. They may be sent as a gift to another registered TriciGo user via the «Gift» feature, retaining their closed-loop transport-credit nature: gifted balance can only be used to pay for rides within the platform and is not redeemable for money. Credits are purchased in advance and are consumed when paying for rides.

8. ACCEPTABLE USE OF CREDITS
TriciCoin credits may only be used to pay for rides within the TriciGo platform. Each top-up is subject to limits: a minimum of 20 USD and a maximum of 500 USD per transaction. We monitor anomalous usage patterns and reserve the right to suspend an account upon any indication of misuse or fraudulent use of credits.

9. CARD PAYMENT SECURITY
Card payment processing is carried out through a payment provider certified under the PCI-DSS Level 1 standard. MACH DIGITAL TECH S.R.L. does not store card data on its systems; its payment environment qualifies as PCI-DSS SAQ-A.

10. CHARGE IDENTIFICATION
Charges related to your top-ups will appear on your card statement with the description "TRICIGO MOBILITY RO".

11. CANCELLATIONS
You may cancel a ride before the driver arrives at the pickup point. Frequent or late cancellations may result in temporary restrictions on your account. Drivers may also cancel rides under justified circumstances.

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
These Terms and Conditions are governed by and construed in accordance with Romanian law. Any dispute arising from the use of the TriciGo platform shall be submitted to the competent courts of Brașov, Romania, without prejudice to a consumer user's right to bring proceedings before the courts of their place of habitual residence under applicable consumer-protection law. These terms do not affect the mandatory rights granted to the user under the law of their country of residence. The transport service is provided by independent drivers and is physically carried out in Cuba, where it is subject to the transport and traffic regulations applicable in Cuba. The contractual relationship between the user and MACH DIGITAL TECH S.R.L. —including the platform, TriciCoin credits, and these Terms— is governed by Romanian law as set out above; Cuban transport legislation governs the actual provision of the ride, not the contractual relationship with the platform.

18. CONTACT
For inquiries about these Terms and Conditions: soporte@tricigo.com.$body$,
'2026-05-30 12:14:56+00');
INSERT INTO public.cms_content (slug, title_es, title_en, body_es, body_en, updated_at) VALUES ('privacy', 'Política de Privacidad', 'Privacy Policy',
$body$Esta Política de Privacidad describe cómo MACH DIGITAL TECH S.R.L., operador de TriciGo, recopila, usa, almacena y protege tu información personal cuando utilizas nuestros servicios de transporte.

Última actualización: 30 de mayo de 2026

1. INTRODUCCIÓN
TriciGo ("nosotros", "nuestro") opera la aplicación móvil y el sitio web TriciGo. Esta Política de Privacidad describe cómo recopilamos, usamos, almacenamos y protegemos tu información personal cuando utilizas nuestros servicios de transporte.

2. RESPONSABLE DEL TRATAMIENTO
El responsable del tratamiento de tus datos personales es MACH DIGITAL TECH S.R.L., sociedad constituida en Brașov, Rumanía. Para cualquier consulta relacionada con la protección de datos puedes contactar a nuestro responsable de protección de datos en soporte@tricigo.com.

3. BASE LEGAL DEL TRATAMIENTO
Tratamos tus datos personales conforme al Artículo 6 del Reglamento General de Protección de Datos (GDPR). Las bases legales aplicables son: la ejecución del contrato de servicio que nos vincula contigo; nuestro interés legítimo en garantizar la seguridad de la plataforma y prevenir el fraude; y tu consentimiento, cuando este sea requerido para un tratamiento específico.

4. INFORMACIÓN QUE RECOPILAMOS
Recopilamos la siguiente información para prestarte el servicio:
- Nombre completo y número de teléfono (registro de cuenta)
- Correo electrónico (opcional)
- Foto de perfil (opcional)
- Ubicación en tiempo real (pasajeros: durante el uso activo de la app; conductores: también en segundo plano únicamente mientras tienen un viaje activo, para que el pasajero los vea llegar en el mapa)
- Historial de viajes (origen, destino, tarifa, fecha y hora), calificaciones y reseñas posteriores al viaje
- Datos de tus contactos de confianza o de emergencia que ingresas manualmente (nombre y teléfono de un tercero), usados para compartir tu viaje y para alertas de seguridad (SOS)
- Conductores: número de documento de identidad y fotos de documentos de verificación (carné de identidad, licencia de conducción, fotos del vehículo y selfie de verificación), recopilados para el proceso de verificación (KYC) y cumplimiento
- Información de pago (saldo de créditos de viaje TriciCoin, transacciones)
- Información del dispositivo (modelo, sistema operativo, token de notificaciones push, identificador para prevención de fraude) y registros de fallos y diagnóstico

5. CÓMO USAMOS TU INFORMACIÓN
Usamos tu información exclusivamente para:
- Conectarte con conductores y gestionar tus viajes
- Mejorar la calidad del servicio y la experiencia del usuario
- Garantizar la seguridad de pasajeros y conductores
- Enviarte notificaciones sobre tus viajes y actualizaciones del servicio
- Cumplir con obligaciones legales aplicables

6. COMPARTIR INFORMACIÓN
Compartimos tu nombre y ubicación con el conductor asignado a tu viaje para que pueda recogerte. No vendemos, alquilamos ni compartimos tu información personal con terceros para fines comerciales. Podemos compartir datos anonimizados con fines estadísticos. Si usas la función "Regalo" para enviar saldo a otro usuario de TriciGo, usamos el teléfono o el código que ingresas únicamente para identificar al destinatario; el saldo es de circuito cerrado (solo se usa en viajes) y no se convierte en efectivo.

7. ENCARGADOS DEL TRATAMIENTO
Recurrimos a proveedores que procesan datos personales por cuenta de TriciGo, bajo instrucciones contractuales: Supabase (backend y base de datos), NETOPIA Payments (procesamiento de pagos con tarjeta), Mapbox (servicios de mapas), Sentry (registro de errores y diagnóstico), Google Firebase Cloud Messaging (notificaciones push) y PostHog (analítica de producto, alojada en Estados Unidos). Algunos de estos proveedores pueden implicar transferencias internacionales de datos, sujetas siempre a garantías adecuadas conforme al GDPR.

8. RETENCIÓN DE DATOS
Conservamos tu información personal mientras mantengas tu cuenta activa. Puedes solicitar la eliminación de tu cuenta y datos asociados en cualquier momento contactándonos. El historial de viajes se conserva por un período mínimo de 1 año por requisitos legales y de seguridad.

9. TUS DERECHOS
Tienes derecho a:
- Acceder a tu información personal almacenada
- Solicitar la corrección de datos inexactos
- Solicitar la eliminación de tu cuenta y datos
- Solicitar una copia de tus datos en formato portable

10. AUTORIDAD DE CONTROL
La autoridad de control competente es la ANSPDCP (Autoritatea Națională de Supraveghere a Prelucrării Datelor cu Caracter Personal), la autoridad nacional de protección de datos de Rumanía. Si consideras que el tratamiento de tus datos personales infringe la normativa aplicable, tienes derecho a presentar una reclamación ante ella.

11. SEGURIDAD
Implementamos medidas de seguridad técnicas y organizativas para proteger tu información, incluyendo cifrado en tránsito (TLS/SSL), autenticación segura y acceso restringido a datos personales. Sin embargo, ningún sistema es 100% seguro.

12. MENORES DE EDAD
TriciGo no está dirigido a menores de 18 años. No recopilamos intencionalmente información de menores. Si descubrimos que hemos recopilado datos de un menor, los eliminaremos de inmediato.

13. CAMBIOS A ESTA POLÍTICA
Podemos actualizar esta Política de Privacidad ocasionalmente. Te notificaremos sobre cambios significativos a través de la aplicación o por otros medios. El uso continuado del servicio después de los cambios constituye tu aceptación.

14. CONTACTO
Si tienes preguntas sobre esta Política de Privacidad o deseas ejercer tus derechos, contáctanos en soporte@tricigo.com.$body$,
$body$This Privacy Policy describes how MACH DIGITAL TECH S.R.L., operator of TriciGo, collects, uses, stores, and protects your personal information when you use our transportation services.

Last updated: May 30, 2026

1. INTRODUCTION
TriciGo ("we", "our") operates the TriciGo mobile application and website. This Privacy Policy describes how we collect, use, store, and protect your personal information when you use our transportation services.

2. DATA CONTROLLER
The controller of your personal data is MACH DIGITAL TECH S.R.L., a company incorporated in Brașov, Romania. For any data protection inquiries, you may contact our data protection contact at soporte@tricigo.com.

3. LEGAL BASIS FOR PROCESSING
We process your personal data in accordance with Article 6 of the General Data Protection Regulation (GDPR). The applicable legal bases are: performance of the service contract between you and us; our legitimate interest in ensuring platform security and preventing fraud; and your consent, where it is required for a specific processing activity.

4. INFORMATION WE COLLECT
We collect the following information to provide you with the service:
- Full name and phone number (account registration)
- Email address (optional)
- Profile photo (optional)
- Real-time location (passengers: during active app use; drivers: also in the background, only while they have an active trip, so the passenger can watch them approach on the map)
- Ride history (origin, destination, fare, date and time), and post-trip ratings and reviews
- Details of your trusted or emergency contacts that you enter manually (a third party's name and phone number), used for trip sharing and safety (SOS) alerts
- Drivers: national identity document number and verification document photos (ID card, driver's license, vehicle photos, and verification selfie), collected for the verification (KYC) and compliance process
- Payment information (TriciCoin trip credit balance, transactions)
- Device information (model, operating system, push notification token, fraud-prevention identifier) and crash and diagnostic logs

5. HOW WE USE YOUR INFORMATION
We use your information exclusively to:
- Connect you with drivers and manage your rides
- Improve service quality and user experience
- Ensure the safety of passengers and drivers
- Send you notifications about your rides and service updates
- Comply with applicable legal obligations

6. INFORMATION SHARING
We share your name and location with the driver assigned to your ride so they can pick you up. We do not sell, rent, or share your personal information with third parties for commercial purposes. We may share anonymized data for statistical purposes. If you use the "Gift" feature to send balance to another TriciGo user, we use the phone number or code you enter solely to identify the recipient; the balance is closed-loop (usable only for rides) and cannot be converted to cash.

7. DATA PROCESSORS
We rely on providers that process personal data on TriciGo's behalf, under contractual instructions: Supabase (backend and database), NETOPIA Payments (card payment processing), Mapbox (mapping services), Sentry (error logging and diagnostics), Google Firebase Cloud Messaging (push notifications), and PostHog (product analytics, hosted in the United States). Some of these providers may involve international data transfers, which are always subject to adequate safeguards under the GDPR.

8. DATA RETENTION
We retain your personal information as long as your account remains active. You may request deletion of your account and associated data at any time by contacting us. Ride history is retained for a minimum of 1 year for legal and safety requirements.

9. YOUR RIGHTS
You have the right to:
- Access your stored personal information
- Request correction of inaccurate data
- Request deletion of your account and data
- Request a copy of your data in a portable format

10. SUPERVISORY AUTHORITY
The competent supervisory authority is the ANSPDCP (Autoritatea Națională de Supraveghere a Prelucrării Datelor cu Caracter Personal), Romania's national data protection authority. If you believe the processing of your personal data infringes applicable law, you have the right to lodge a complaint with it.

11. SECURITY
We implement technical and organizational security measures to protect your information, including encryption in transit (TLS/SSL), secure authentication, and restricted access to personal data. However, no system is 100% secure.

12. CHILDREN
TriciGo is not directed at children under 18 years of age. We do not knowingly collect information from minors. If we discover we have collected data from a minor, we will promptly delete it.

13. CHANGES TO THIS POLICY
We may update this Privacy Policy from time to time. We will notify you of significant changes through the application or other means. Continued use of the service after changes constitutes your acceptance.

14. CONTACT
If you have questions about this Privacy Policy or wish to exercise your rights, contact us at soporte@tricigo.com.$body$,
'2026-10-08 08:56:30+00');
INSERT INTO public.cms_content (slug, title_es, title_en, body_es, body_en, updated_at) VALUES ('control', 'Control', 'Control',
'Última actualización: 30 de mayo de 2026 — sin cambios', 'Last updated: May 30, 2026 — unchanged', '2026-05-30 00:00:00+00');
RESET ROLE;
