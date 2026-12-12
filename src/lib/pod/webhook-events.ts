/**
 * The Printful events the site's webhook asks for. Printful only sends a new list once
 * someone presses Connect webhooks on Orders, so the go-live checklist names them too.
 * Plain data, so the go-live page can show it. Only types POST /v2/webhooks accepts: Printful
 * also sends shipment_delivered, which the site still reads, but it can't be asked for.
 */
export const PRINTFUL_WEBHOOK_EVENTS = [
  "order_created",
  "order_updated",
  "order_failed",
  "order_canceled",
  "order_put_hold",
  "order_put_hold_approval",
  "order_remove_hold",
  "shipment_sent",
  "shipment_canceled",
  "shipment_put_hold",
  "shipment_put_hold_approval",
  "shipment_remove_hold",
  "mockup_task_finished",
] as const;
