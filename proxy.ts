import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  // Only try Supabase auth if env vars are properly configured
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  const isConfigured =
    supabaseUrl &&
    supabaseKey &&
    supabaseUrl.startsWith("https://") &&
    supabaseUrl.includes(".supabase.co") &&
    supabaseKey.length > 50;

  if (!isConfigured) {
    // Supabase not configured yet - allow all requests (demo mode)
    return supabaseResponse;
  }

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options)
        );
      },
    },
  });

  // Refresh session if expired
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;

  // Check for demo mode (cookie or query param)
  const isDemoMode =
    request.nextUrl.searchParams.get("demo") === "1" ||
    request.cookies.get("kuentas_demo")?.value === "1";

  // Protect dashboard routes (allow demo mode)
  if (pathname.startsWith("/dashboard") && !user && !isDemoMode) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("redirect", pathname);
    return NextResponse.redirect(url);
  }

  // Quien abre la demo con un enlace (?demo=1) puede moverse por todo el panel, como con «Probar sin registro»: sin la
  // cookie, el primer clic en el menú acababa en la pantalla de entrar.
  if (pathname.startsWith("/dashboard") && !user && request.nextUrl.searchParams.get("demo") === "1") {
    supabaseResponse.cookies.set("kuentas_demo", "1", { path: "/", maxAge: 86400, sameSite: "lax" });
  }

  // Redirect authenticated users away from auth pages
  const isAuthRoute = pathname === "/login" || pathname.startsWith("/registro");
  // Menos a quien vuelve del correo a poner una contraseña nueva: el enlace ya le ha abierto la sesión, y mandarlo al
  // panel lo dejaba sin el sitio donde escribirla.
  const poneContrasena = pathname === "/login" && request.nextUrl.searchParams.get("reset") === "1";
  if (isAuthRoute && user && !poneContrasena) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return NextResponse.redirect(url);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|logo.png|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
