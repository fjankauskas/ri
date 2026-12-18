import Alert from "@/components/Alert";
import { Card, Pill } from "@/components/ui";
import { saveAccountantProfile } from "@/app/accounting-actions";
import { VERIFICATION } from "@/lib/acct";
import type { View } from "@/lib/view";
import type { AcctViewCtx } from "../page";

export default async function ProfileView({ profile: p, user }: AcctViewCtx): Promise<View> {
  const [vt, vtone] = VERIFICATION[p?.verification_status ?? "UNVERIFIED"];
  const main = (
    <div className="grid max-w-3xl gap-6">
      {!p && <Alert tone="info" title="Bienvenido al portal contable">Completá tu perfil profesional para empezar. Las empresas te invitan con tu email ({user.email}) y vos aceptás desde «Mis clientes». Desde una sola cuenta trabajás con todas.</Alert>}
      <Card>
        <form action={saveAccountantProfile} className="fgrid"><input type="hidden" name="back" value={p ? "/contador?v=profile" : "/contador"} />
          <label className="full">Nombre y apellido<input name="full_name" required minLength={2} maxLength={120} defaultValue={p?.full_name ?? ""} autoComplete="name" /></label>
          <label>Estudio contable <span className="mu">(opcional)</span><input name="firm_name" maxLength={120} defaultValue={p?.firm_name ?? ""} /></label>
          <label>Teléfono <span className="mu">(opcional)</span><input name="phone" type="tel" maxLength={40} defaultValue={p?.phone ?? ""} /></label>
          <label>Matrícula<input name="license_number" maxLength={40} defaultValue={p?.license_number ?? ""} placeholder="Ej.: T. 123 F. 45" /></label>
          <label>Consejo profesional<input name="professional_registry" maxLength={80} defaultValue={p?.professional_registry ?? ""} placeholder="Ej.: CPCE Córdoba" /></label>
          <label>Provincia<input name="province" maxLength={60} defaultValue={p?.province ?? ""} /></label>
          <label>Ciudad<input name="city" maxLength={80} defaultValue={p?.city ?? ""} /></label>
          <label className="full">Especialidades y tipos de negocio que atendés<input name="specialties" maxLength={300} defaultValue={p?.specialties ?? ""} placeholder="Ej.: monotributo, responsables inscriptos, comercios, gastronomía" /></label>
          <label className="full">Presentación <span className="mu">(opcional)</span><textarea name="bio" rows={3} maxLength={1000} defaultValue={p?.bio ?? ""} /></label>
          <label>Email de contacto público <span className="mu">(opcional)</span><input name="contact_email" type="email" defaultValue={p?.contact_email ?? ""} /></label>
          <label className="full flex! flex-row! items-start gap-2"><input type="checkbox" name="public_listing" defaultChecked={!!p?.public_listing} className="mt-1 shrink-0" />
            <span>Aparecer en «Buscar contador»<span className="block text-xs font-normal text-mute">Las empresas de la plataforma ven tu nombre, estudio, zona, especialidades y presentación (no tu email de cuenta) y pueden invitarte.</span></span></label>
          <div className="full"><button className="btn btn-green">{p ? "Guardar perfil" : "Crear perfil y entrar"}</button></div>
        </form>
      </Card>
    </div>
  );
  const aside = p ? (
    <Card title="Verificación de matrícula"><Pill tone={vtone}>{vt}</Pill><p className="mt-3 text-sm text-mute">La matrícula la verifica el equipo de la plataforma. Si la cambiás, vuelve a quedar en verificación. Las empresas ven el estado al invitarte.</p></Card>
  ) : undefined;
  return { title: "Perfil profesional", intro: "Así te ven las empresas que atendés.", main, aside };
}
