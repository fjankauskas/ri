import { call, withKey } from "@/lib/ecosystem";
export const DELETE = withKey((key) => call("eco_disconnect", { p_key_hash: key }));
