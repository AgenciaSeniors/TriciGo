---
{
  "title": "Entrar en la app de conductor por SMS o correo",
  "date": "2026-12-18",
  "audience": "conductor",
  "features": [
    "sign-in"
  ],
  "screens": [
    "apps/driver/app/(auth)/login.tsx",
    "apps/driver/app/(auth)/verify-otp.tsx",
    "apps/driver/app/(auth)/email-login.tsx",
    "apps/web/src/app/auth/email-confirmed/page.tsx"
  ]
}
---

1. Comprueba el prefijo y el número de tu teléfono. Para un móvil cubano, escribe los ocho dígitos después de +53 y toca **Enviar código**.
2. Escribe los seis dígitos del último SMS de TriciGo. La app comprueba el código automáticamente. Si aparece un aviso de conexión inestable y te pide que toques **Verificar** otra vez, hazlo para volver a cargar tu perfil.
3. Si el código venció o no llegó, comprueba el número y espera a que termine la cuenta regresiva para tocar **Reenviar código**.

Si el envío de SMS está en pausa y ya confirmaste tu correo en el perfil, vuelve al inicio de sesión. Toca **Continuar con mi correo**, escribe esa dirección y toca **Enviarme el enlace**. Abre el enlace en el teléfono donde lo pediste. Sirve una sola vez y vence en una hora.

El enlace para confirmar un correo en el perfil y el enlace para entrar cumplen funciones distintas. Si acabas de confirmar el correo, vuelve a la app y pide el enlace de inicio de sesión. Guarda para ti los códigos y los enlaces.
