// Пароль на демо (basic auth браузера). Защищает и страницу, и /api/check, /api/answer, чтобы ключ OpenAI не тратили чужие.
// DEMO_PASSWORD задан → нужен этот пароль (логин любой).
// Не задан: пускаем всех (и локально, и на Vercel). Nur 30.11: «пока без пароля». Включить = задать DEMO_PASSWORD в Vercel и передеплоить.
import { NextResponse, type NextRequest } from "next/server";

export function proxy(req: NextRequest) {
  const pass = process.env.DEMO_PASSWORD ?? "";
  if (!pass) return NextResponse.next();
  const h = req.headers.get("authorization") ?? "";
  if (h.startsWith("Basic ")) {
    let decoded = "";
    try { decoded = atob(h.slice(6)); } catch { /* битый заголовок → 401 ниже */ }
    const given = decoded.slice(decoded.indexOf(":") + 1);
    if (decoded.includes(":") && given === pass) return NextResponse.next();
  }
  return new NextResponse("Нужен пароль", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Dalel AI", charset="UTF-8"' } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
