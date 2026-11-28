// Pure helpers for the owner "signing link requested" email. No imports (testable in vitest).

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildOwnerLinkEmail(p: {
  companyName: string;
  requesterName: string | null;
  requesterEmail: string | null;
  reasonLine: string;
  mainContactName: string | null;
}): { subject: string; html: string } {
  const who = [p.requesterName, p.requesterEmail ? `(${p.requesterEmail})` : null].filter(Boolean).join(" ") || "inconnu";
  const contact = p.mainContactName
    ? `Contact principal Sellsy : ${p.mainContactName}`
    : "pas de contact principal dans Sellsy";
  const html = `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px">
  <h2 style="margin:0 0 16px">Demande de lien de signature du mandat</h2>
  <p><strong>Client :</strong> ${escapeHtml(p.companyName)}</p>
  <p><strong>Demandé par :</strong> ${escapeHtml(who)}</p>
  <p><strong>Raison :</strong> ${escapeHtml(p.reasonLine)}</p>
  <p>${escapeHtml(contact)}</p>
  <p>Envoyez l'invitation au mandat depuis Sellsy (fiche client → Prélèvement).</p>
</div>`;
  return { subject: `Client ${p.companyName} demande le lien de signature du mandat`, html };
}
