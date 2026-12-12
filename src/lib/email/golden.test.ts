import { describe, expect, it } from "vitest";
import { resetPasswordEmail, verifyEmail } from "./account-emails.ts";
import { placedEmail, shippedEmail, shopAlertEmail, type OrderMail } from "./order-emails.ts";

// Golden copies of every email the shop sends. A refactor of where their colours and
// fonts come from must leave every byte the same.

const mail = (sandbox: boolean): OrderMail => ({
  orderId: "0f5c2a9e-1b7d-4c3e-9a8f-2d6e4b1c7a90",
  name: "Dre Moss",
  items: [
    { title: "Paid In Full Tee", size: "L", quantity: 1 },
    { title: "Royal Leg Jogger", size: "M", quantity: 2 },
  ],
  totalCents: 11800,
  currency: "usd",
  sandbox,
  trackingUrl: "https://track.example.com/abc",
  trackingNumber: "1Z999",
  origin: "https://shop.example.com",
});

describe("email golden copies", () => {
  for (const sandbox of [false, true]) {
    describe(sandbox ? "sandbox" : "live", () => {
      it("order placed", () => {
        expect(placedEmail(mail(sandbox))).toMatchSnapshot();
      });

      it("order shipped", () => {
        expect(shippedEmail(mail(sandbox))).toMatchSnapshot();
      });

      for (const status of ["failed", "printer", "needs_review"] as const) {
        it(`shop alert, ${status}`, () => {
          expect(
            shopAlertEmail({
              ...mail(sandbox),
              status,
              reason: "Printful said the file was too small.",
              buyerEmail: "dre@example.com",
            }),
          ).toMatchSnapshot();
        });
      }

      it("shop alert, held at Printful with an approval sheet", () => {
        expect(
          shopAlertEmail({
            ...mail(sandbox),
            status: "held",
            reason: "The stitch file needs your OK before it is made.",
            buyerEmail: "dre@example.com",
            link: "https://www.printful.com/dashboard/approval-sheets/77?x=1&y=2",
          }),
        ).toMatchSnapshot();
      });

      it("shop alert, canceled at Printful after the buyer disputed the charge", () => {
        expect(
          shopAlertEmail({ ...mail(sandbox), status: "canceled", reason: "", buyerEmail: "dre@example.com", disputed: true }),
        ).toMatchSnapshot();
      });

      it("shop alert, canceled at Printful", () => {
        expect(
          shopAlertEmail({
            ...mail(sandbox),
            status: "canceled",
            reason: "",
            buyerEmail: "dre@example.com",
          }),
        ).toMatchSnapshot();
      });
    });
  }

  it("verify and reset", () => {
    const input = { name: "Dre Moss", url: "https://shop.example.com/verify?token=t" };
    expect(verifyEmail(input)).toMatchSnapshot();
    expect(resetPasswordEmail(input)).toMatchSnapshot();
  });
});
