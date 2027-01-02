---
{
  "title": "Entrar como pasajero y confirmar tu teléfono",
  "date": "2026-12-23",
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

1. En la app o en [la web](https://tricigo.com/login), escribe tu número. Si es un móvil cubano, pon los ocho dígitos después de +53. Si es de otro país, en la app toca **Mi número es de otro país** y escribe + y el código del país antes del número. En la web, cambia +53 por el código de tu país.
2. Toca **Enviar código** y escribe los seis dígitos del SMS. El código se comprueba solo al escribir el último. No lo compartas con nadie.
3. Si es la primera vez que entras con tu teléfono, escribe tu nombre y toca **Continuar**. Lo demás es opcional.

## Si el código no llega o no funciona

- Revisa el número. Si está mal, toca **Volver** en la app o **Cambiar número** en la web.
- Espera a que termine la cuenta regresiva y toca **Reenviar código**. Si te llegaron varios SMS, usa el último.
- Si lees que se pidieron demasiados códigos y ya te llegó uno, en la app toca **¿Ya te llegó un código? Escríbelo**. En la web, escríbelo en la pantalla que se abre.
- Si lees que la conexión es inestable, toca **Verificar** otra vez. No pidas otro código.
- Si lees que por ahora no se pueden enviar códigos por SMS, inténtalo más tarde.

## Entrar con Google o Apple

Toca **Continuar con Google** o, si aparece, **Continuar con Apple**. La primera vez tienes que confirmar tu teléfono con un código por SMS. En la app, toca **Verificar** después de escribirlo.

Si ya tienes una cuenta con tu teléfono, entra con el teléfono, porque Google y Apple pueden abrir otra. Si lees que el número ya tiene una cuenta, toca **¿Cuenta equivocada? Cerrar sesión** y entra con tu teléfono.
