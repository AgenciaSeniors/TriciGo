---
{
  "title": "Entrar como pasajero y confirmar tu teléfono",
  "date": "2026-12-18",
  "audience": "pasajero",
  "features": [
    "sign-in"
  ],
  "screens": [
    "apps/client/app/(auth)/login.tsx",
    "apps/client/app/(auth)/verify-otp.tsx",
    "apps/client/app/(auth)/verify-phone.tsx",
    "apps/client/app/(auth)/complete-profile.tsx",
    "apps/web/src/app/login/page.tsx",
    "apps/web/src/app/verify-phone/page.tsx",
    "apps/web/src/app/complete-profile/page.tsx",
    "apps/web/src/app/auth/callback/page.tsx",
    "apps/web/src/app/auth/email-confirmed/page.tsx"
  ]
}
---

1. En la app de pasajero o en [la web](https://tricigo.com/login), comprueba el prefijo. Para un móvil cubano, escribe los ocho dígitos después de +53. Si usas un número de otro país, cambia el prefijo antes de continuar.
2. Toca **Enviar código**. Si la pantalla te indica que ya tienes un código, busca el último SMS que recibiste. Escribe sus seis dígitos. La comprobación comienza al escribir el último dígito. Si la app te pide que vuelvas a cargar el perfil por un problema de conexión, toca **Verificar** otra vez.
3. Si el código venció o no llegó, comprueba el número y espera a que termine la cuenta regresiva para tocar **Reenviar código**. Si el envío está en pausa, vuelve a intentarlo más tarde. Nunca compartas el código.

Si eliges Google o Apple, vuelve a TriciGo al terminar. Puede que tengas que confirmar tu teléfono por SMS y completar tu nombre. Recibir promociones es opcional.

Si abriste un enlace para confirmar tu correo, vuelve a la app cuando veas la confirmación. Si el enlace venció, guarda de nuevo el correo desde tu perfil para pedir otro.
