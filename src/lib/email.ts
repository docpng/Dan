import type { Address, Env, Order, OrderItem } from '../types';
import type { Settings } from './settings';
import { CARRIERS, money, trackingUrl } from './util';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export async function sendEmail(env: Env, s: Settings, msg: { to: string; subject: string; html: string; replyTo?: string }) {
  if (!env.RESEND_API_KEY) {
    console.log(`[email skipped: RESEND_API_KEY not set] to=${msg.to} subject=${msg.subject}`);
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: s.email_from,
      to: [msg.to],
      subject: msg.subject,
      html: msg.html,
      ...(msg.replyTo || s.contact_email ? { reply_to: msg.replyTo || s.contact_email } : {}),
    }),
  });
  if (!res.ok) console.error('Resend error', res.status, await res.text().catch(() => ''));
}

export function formatAddress(json: string | null): string[] {
  if (!json) return [];
  try {
    const a = JSON.parse(json) as Address;
    return [a.line1, a.line2, [a.city, a.state].filter(Boolean).join(', ') + (a.postal_code ? ` ${a.postal_code}` : ''), a.country].filter(
      (x): x is string => !!x && !!x.trim()
    );
  } catch {
    return [];
  }
}

function frame(s: Settings, title: string, body: string) {
  return `<!doctype html><html><body style="margin:0;background:#0b0f0c;font-family:Georgia,'Times New Roman',serif;color:#e8ece9">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0b0f0c;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#121814;border:1px solid #223028;border-radius:12px">
<tr><td style="padding:28px 32px 8px"><div style="color:#1fbf80;letter-spacing:3px;font-size:12px;text-transform:uppercase">${esc(s.store_name)}</div>
<h1 style="margin:8px 0 0;font-size:26px;color:#ffffff">${esc(title)}</h1></td></tr>
<tr><td style="padding:8px 32px 28px;font-size:15px;line-height:1.6">${body}</td></tr></table>
<p style="color:#7c8a82;font-size:12px;margin:16px 0 0">${esc(s.store_name)}${s.contact_phone ? ' &middot; ' + esc(s.contact_phone) : ''}</p>
</td></tr></table></body></html>`;
}

function itemsTable(order: Order, items: OrderItem[]) {
  const rows = items
    .map(
      (i) => `<tr><td style="padding:8px 0;border-bottom:1px solid #223028">${esc(i.product_name)}${
        i.variant_name !== 'Default' ? ` <span style="color:#9aa8a0">(${esc(i.variant_name)})</span>` : ''
      } &times; ${i.qty}</td><td align="right" style="padding:8px 0;border-bottom:1px solid #223028">${money(i.unit_price_cents * i.qty)}</td></tr>`
    )
    .join('');
  const line = (label: string, cents: number, bold = false) =>
    `<tr><td style="padding:4px 0;${bold ? 'font-weight:bold;color:#fff' : 'color:#9aa8a0'}">${label}</td><td align="right" style="padding:4px 0;${
      bold ? 'font-weight:bold;color:#fff' : ''
    }">${money(cents)}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0">${rows}
${line('Subtotal', order.subtotal_cents)}
${order.discount_cents ? line(`Discount${order.discount_code ? ' (' + esc(order.discount_code.toUpperCase()) + ')' : ''}`, -order.discount_cents) : ''}
${line('Shipping', order.shipping_cents)}
${order.tax_cents ? line('Tax', order.tax_cents) : ''}
${line('Total', order.total_cents, true)}</table>`;
}

export async function sendOrderEmails(env: Env, s: Settings, order: Order, items: OrderItem[]) {
  const address = formatAddress(order.shipping_address);
  const shipTo = address.length
    ? `<p style="margin:16px 0 0"><strong style="color:#fff">Shipping to</strong><br>${esc(order.shipping_name)}<br>${address.map(esc).join('<br>')}</p>`
    : '';
  const tasks: Promise<void>[] = [];
  if (order.email) {
    const body = `<p>Thanks${order.customer_name ? ', ' + esc(order.customer_name.split(' ')[0]) : ''}! We got your order <strong style="color:#fff">#${esc(
      order.public_id
    )}</strong> and will email you tracking as soon as it ships.</p>${itemsTable(order, items)}${shipTo}
<p style="margin-top:20px"><a href="${esc(env.SITE_URL)}/order-status?order=${esc(order.public_id)}" style="color:#1fbf80">Check your order status</a></p>`;
    tasks.push(sendEmail(env, s, { to: order.email, subject: `Order #${order.public_id} confirmed`, html: frame(s, 'Order confirmed', body) }));
  }
  if (s.admin_notify_email) {
    const body = `<p>New order <strong style="color:#fff">#${esc(order.public_id)}</strong> from ${esc(order.customer_name)} (${esc(order.email)}).</p>
${itemsTable(order, items)}${shipTo}
<p><a href="${esc(env.SITE_URL)}/admin/orders/${order.id}" style="color:#1fbf80">Open in admin</a></p>`;
    tasks.push(
      sendEmail(env, s, {
        to: s.admin_notify_email,
        subject: `New order #${order.public_id} (${money(order.total_cents)})`,
        html: frame(s, 'New order', body),
        replyTo: order.email ?? undefined,
      })
    );
  }
  await Promise.all(tasks);
}

export async function sendShippedEmail(env: Env, s: Settings, order: Order, items: OrderItem[]) {
  if (!order.email) return;
  const url = trackingUrl(order.carrier, order.tracking_number);
  const carrier = order.carrier ? CARRIERS[order.carrier]?.label ?? order.carrier : '';
  const tracking = order.tracking_number
    ? `<p>${esc(carrier)} tracking number: ${
        url ? `<a href="${esc(url)}" style="color:#1fbf80">${esc(order.tracking_number)}</a>` : `<strong>${esc(order.tracking_number)}</strong>`
      }</p>`
    : '';
  const body = `<p>Good news: order <strong style="color:#fff">#${esc(order.public_id)}</strong> is on its way.</p>${tracking}${itemsTable(order, items)}`;
  await sendEmail(env, s, { to: order.email, subject: `Order #${order.public_id} has shipped`, html: frame(s, 'Your order shipped', body) });
}
