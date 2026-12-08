// Cookie que marca «entró con el link de recuperación de contraseña»: habilita elegir una nueva sin pedir la actual.
export const RESET_COOKIE = "ri_pw_reset";
export const RESET_MAX_AGE = 15 * 60; // 15 minutos
/** Solo rutas internas (evita redirecciones abiertas a otros sitios). */
export const safeNext = (n: string | null | undefined, def = "/") => (n && /^\/(?!\/)[\w\-./?=&%]*$/.test(n) ? n : def);
