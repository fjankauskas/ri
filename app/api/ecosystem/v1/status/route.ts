import { NextResponse } from "next/server";
import { call, CAPABILITIES, links, panelUrl, withKey } from "@/lib/ecosystem";
export const GET = withKey(async (key) => { const r = await call("eco_status", { p_key_hash: key }); return r.ok ? NextResponse.json({ ...(await r.json()), capabilities: CAPABILITIES, panelUrl: panelUrl(), links: links() }, { headers: { "Cache-Control": "no-store" } }) : r; });
