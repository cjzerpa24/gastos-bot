import type { PasswordError } from "../domain/credentials";

/** User-facing messages (Spanish). */

export const EXAMPLE_EXPENSE = "/g 25 usd almuerzo comida efectivo";

export const msg = {
  welcomeAnon:
    "👋 ¡Hola! Soy tu bot de gastos en USD y Bs.\n\n" +
    "• /registro — crear tu cuenta\n" +
    "• /login — iniciar sesión\n" +
    "• /recuperar — olvidé mi clave\n" +
    "• /ayuda — ver la ayuda",
  welcomeUser:
    "👋 ¡Hola de nuevo! Ya tienes sesión activa.\n\n" +
    "Toca ➕ Nuevo gasto en el menú de abajo, o escríbelo así: " +
    `${EXAMPLE_EXPENSE}\n` +
    "Usa /ayuda para ver todos los comandos.",
  helpAnon:
    "ℹ️ Ayuda\n\n" +
    "Para usar el bot necesitas una cuenta:\n" +
    "• /registro — crear tu cuenta (email o teléfono + clave)\n" +
    "• /login — iniciar sesión\n" +
    "• /recuperar — olvidé mi clave\n" +
    "• /cancelar — cancelar el proceso en curso",
  helpUser:
    "ℹ️ Ayuda\n\n" +
    "Usa los botones del menú (➕ Nuevo gasto, 💱 Tasas, 📊 Resumen…): te pido los datos paso a paso. Si no ves el menú, envía /menu.\n\n" +
    "Gastos\n" +
    `• /g <monto> <moneda> <descripción> <categoría> <método> — ej.: ${EXAMPLE_EXPENSE}\n` +
    "   La categoría y el método se reconocen por su nombre (comida, pm, zelle…); si falta alguno te pregunto con botones.\n" +
    "   Opcional: t=305,5 (tasa) · d=ayer (fecha) · !pendiente · // nota\n" +
    "• 📷 Envía la foto de una factura fiscal (SENIAT): leo el TOTAL en Bs., el comercio y la fecha, y te pregunto la categoría y el método\n" +
    "• /tasa [valor] — ver las tasas del día (BCV, euro, USDT) o guardar la tuya\n" +
    "• /mercado [días] — tasas BCV y USDT por día\n" +
    "• /resumen [AAAA-MM | MM | anterior] — resumen del mes\n" +
    "• /ultimos [n] — últimos gastos\n" +
    "• /borrar <id> · /estado <id> <estado>\n" +
    "• /exportar [AAAA-MM] — CSV del mes\n" +
    "• /presupuesto [categoría monto] — presupuestos mensuales en $ con avisos al 80 % y al 100 %\n" +
    "• /recurrente — crear un gasto recurrente (alquiler, internet…); ej.: /recurrente 20 usd internet zelle mensual dia=5\n" +
    "• /recurrentes — ver, pagar, omitir, pausar o editar tus recurrentes\n" +
    "• /categorias · /metodos — ver, agregar u ocultar categorías y métodos de pago\n" +
    "• /recordatorio on|off — recordatorio diario de la tasa\n" +
    "• /app — abrir la Mini App\n" +
    "• /web — abrir el dashboard web sin escribir tu clave (enlace de un solo uso)\n\n" +
    "Cuenta\n" +
    "• /perfil · /nombre · /clave · /recuperar · /logout · /cancelar",
  loginRequired: "🔒 Inicia sesión con /login (o crea tu cuenta con /registro).",
  privateOnly: "🔒 Por seguridad solo funciono en chats privados.",
  genericError: "😕 Ocurrió un error inesperado. Intenta de nuevo en un momento.",
  cancelled: "❌ Proceso cancelado.",
  nothingToCancel: "No hay ningún proceso en curso.",
  flowExpired: "⌛ El proceso venció (10 minutos sin respuesta). Empieza de nuevo.",
  locked: "⛔ Demasiados intentos, espera 15 minutos.",

  // registration
  alreadyRegistered: "Ya tienes cuenta, usa /login.",
  askInviteCode: "🔑 Escribe el código de invitación.",
  invalidInviteCode: "❌ Código de invitación inválido. Intenta de nuevo o usa /cancelar.",
  askIdentifier:
    "📧 Escribe tu email o teléfono (ej.: tu@correo.com o 04121234567), " +
    "o toca el botón para compartir tu teléfono.",
  contactNotYours: "Ese contacto no es tuyo. Toca el botón “📱 Compartir mi teléfono”.",
  invalidEmail: "❌ Ese email no es válido. Ejemplo: tu@correo.com",
  invalidPhone: "❌ Ese teléfono no es válido. Ejemplos: 04121234567 o +584121234567",
  identifierTaken: "Ese email o teléfono ya está registrado. Usa /login.",
  askFullName:
    "👤 ¿Cómo te llamas? Escribe tu nombre completo (ej.: María Pérez) o toca «⏭ Omitir».\n" +
    "Puedes cambiarlo después con /nombre.",
  skipFullNameButton: "⏭ Omitir",
  askNewPassword:
    "🔐 Elige una clave: 8 a 64 caracteres, solo letras y números, con al menos una letra y un número.\n" +
    "Borraré tu mensaje apenas lo lea.",
  askRepeatPassword: "🔁 Repite la clave.",
  passwordsDontMatch: "❌ Las claves no coinciden. Escribe la clave de nuevo.",
  accountCreated: `✅ Cuenta creada. Ya puedes registrar gastos. Prueba: ${EXAMPLE_EXPENSE}`,
  accountCreatedAs: (name: string) =>
    `✅ Cuenta creada. ¡Bienvenido/a, ${name}! Ya puedes registrar gastos. Prueba: ${EXAMPLE_EXPENSE}`,

  // login
  alreadyLoggedIn: "Ya tienes una sesión activa. Usa /logout si quieres salir.",
  askLoginIdentifier: "📧 Escribe tu email o teléfono, o toca el botón para compartir tu teléfono.",
  askPassword: "🔐 Escribe tu clave. Borraré tu mensaje apenas lo lea.",
  invalidCredentials:
    "❌ Credenciales inválidas. Intenta de nuevo con /login. ¿Olvidaste tu clave? /recuperar",
  loggedIn: `✅ Sesión iniciada. Prueba: ${EXAMPLE_EXPENSE}`,
  loggedInAs: (name: string) => `✅ Sesión iniciada. ¡Hola, ${name}! Prueba: ${EXAMPLE_EXPENSE}`,

  // logout / password / profile
  loggedOut: "👋 Sesión cerrada.",
  askCurrentPassword: "🔐 Escribe tu clave actual. Borraré tu mensaje apenas lo lea.",
  invalidCurrentPassword: "❌ Clave incorrecta. Intenta de nuevo o usa /cancelar.",
  passwordChanged: "✅ Clave cambiada. Cerré tus otras sesiones.",
  samePassword: "La nueva clave debe ser distinta de la actual.",
  recoverNoAccount: "No hay una cuenta vinculada a este Telegram. Créala con /registro.",
  passwordRecovered:
    "✅ Clave nueva guardada. Cerré todas tus sesiones (bot y web) y te dejé con la sesión iniciada aquí.",
  identifierAdded: "✅ Listo, lo agregué a tu perfil.",
  profileComplete: "Tu perfil ya tiene email y teléfono.",
  sharePhoneButton: "📱 Compartir mi teléfono",
} as const;

export function recoverStartMessage(maskedIdentifier: string): string {
  return (
    `🔑 Vas a crear una clave nueva para tu cuenta ${maskedIdentifier}.\n` +
    "Como esta cuenta está vinculada a tu Telegram, no necesitas la clave anterior.\n\n" +
    msg.askNewPassword +
    "\nUsa /cancelar si no quieres cambiarla."
  );
}

export function passwordErrorMessage(e: PasswordError): string {
  const base = "❌ La clave debe tener 8+ caracteres, letras y números, sin símbolos";
  switch (e) {
    case "length":
      return `${base} (máximo 64). Ejemplo: Ahorro2025xy`;
    case "charset":
      return `${base} ni espacios ni acentos. Ejemplo: Ahorro2025xy`;
    case "needs_letter":
      return `${base}: te falta al menos una letra. Ejemplo: Ahorro2025xy`;
    case "needs_digit":
      return `${base}: te falta al menos un número. Ejemplo: Ahorro2025xy`;
    case "contains_identifier":
      return "❌ La clave no puede contener tu email ni tu teléfono. Elige otra.";
  }
}

export function profileMessage(
  email: string | null,
  phone: string | null,
  phoneVerified: boolean,
  fullName: string | null = null,
) {
  const lines = ["👤 Tu perfil"];
  lines.push(`• Nombre: ${fullName ?? "— (ponlo con /nombre)"}`);
  lines.push(`• Email: ${email ?? "—"}`);
  lines.push(`• Teléfono: ${phone ? `${phone}${phoneVerified ? " ✅ verificado" : ""}` : "—"}`);
  return lines.join("\n");
}
