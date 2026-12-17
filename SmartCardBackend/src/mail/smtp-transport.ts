import nodemailer from "nodemailer";
import { MailConfig } from "../config";
import { MailMessage, MailTransport } from "./card-mail-job";

/** nodemailer over SMTP. Its errors carry `responseCode`, which the job uses to tell 5xx from temporary failures. */
export function smtpTransport(config: MailConfig): MailTransport {
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: config.requireTls,
    auth: config.user ? { user: config.user, pass: config.pass ?? "" } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async send(message: MailMessage) {
      await transporter.sendMail({ from: config.from, to: message.to, subject: message.subject, text: message.text });
    },
  };
}
