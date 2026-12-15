from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
import html
import logging
import os
import smtplib
from typing import Optional
from urllib.parse import quote

import httpx

from app.config import settings

logger = logging.getLogger(__name__)

RESEND_EMAILS_URL = "https://api.resend.com/emails"
_EMAIL_TIMEOUT_SECONDS = 15.0


def _should_use_dev_fallback() -> bool:
    """Return True when email delivery should be stubbed locally instead of hitting external providers."""
    if os.getenv("TESTING", "").strip() == "1":
        return True
    if settings.EMAIL_DEV_PRINT_ONLY:
        return True
    has_resend = bool(settings.RESEND_API_KEY)
    has_webhook = bool(settings.EMAIL_WEBHOOK_URL)
    has_smtp = bool(settings.SMTP_EMAIL and settings.SMTP_APP_PASSWORD)
    return not (has_resend or has_webhook or has_smtp)


def _send_via_resend(
    to_email: str,
    subject: str,
    html_body: str,
    text_body: Optional[str] = None,
) -> bool:
    """Send an email through Resend's HTTPS API using httpx."""
    payload = {
        "from": settings.EMAIL_FROM,
        "to": [to_email],
        "subject": subject,
        "html": html_body,
    }
    if text_body:
        payload["text"] = text_body

    try:
        response = httpx.post(
            RESEND_EMAILS_URL,
            headers={
                "Authorization": f"Bearer {settings.RESEND_API_KEY}",
                "Content-Type": "application/json",
            },
            json=payload,
            timeout=_EMAIL_TIMEOUT_SECONDS,
        )
        if 200 <= response.status_code < 300:
            logger.info("Sent email via Resend to %s (status=%s)", to_email, response.status_code)
            return True

        logger.error(
            "Resend delivery failed for %s (status=%s): %s",
            to_email,
            response.status_code,
            response.text[:300],
        )
        return False
    except Exception as exc:
        logger.error("Resend request error for %s: %s", to_email, exc)
        return False


def _send_via_webhook(
    to_email: str,
    subject: str,
    html_body: str,
    text_body: Optional[str] = None,
) -> bool:
    """Fallback delivery via HTTPS email webhook (e.g., Google Apps Script on port 443)."""
    payload = {
        "to": to_email,
        "subject": subject,
        "html": html_body,
    }
    if text_body:
        payload["text"] = text_body
    if settings.EMAIL_WEBHOOK_SECRET:
        payload["secret"] = settings.EMAIL_WEBHOOK_SECRET

    try:
        response = httpx.post(
            settings.EMAIL_WEBHOOK_URL,
            json=payload,
            timeout=_EMAIL_TIMEOUT_SECONDS,
            follow_redirects=True,
        )
        if 200 <= response.status_code < 300:
            content_type = response.headers.get("content-type", "").lower() if hasattr(response, "headers") else ""
            body_preview = (response.text or "").strip()[:300]
            if "text/html" in content_type or body_preview.lower().startswith(("<!doctype", "<html")):
                logger.error(
                    "Email webhook returned HTML instead of JSON for %s (check Apps Script 'Who has access: Anyone'): %s",
                    to_email,
                    body_preview,
                )
                return False
            try:
                data = response.json()
                if isinstance(data, dict) and data.get("ok") is False:
                    logger.error("Email webhook rejected delivery for %s: %s", to_email, data.get("error", data))
                    return False
            except ValueError:
                logger.error("Email webhook returned non-JSON response for %s: %s", to_email, body_preview)
                return False
            logger.info("Sent email via HTTPS webhook to %s (status=%s)", to_email, response.status_code)
            return True

        logger.error(
            "Email webhook delivery failed for %s (status=%s): %s",
            to_email,
            response.status_code,
            response.text[:300],
        )
        return False
    except Exception as exc:
        logger.error("Email webhook request error for %s: %s", to_email, exc)
        return False


def _brand_name() -> str:
    return (getattr(settings, "APP_NAME", "") or "KPNexora").strip() or "KPNexora"


def _send_via_gmail_smtp(
    to_email: str,
    subject: str,
    html_body: str,
    text_body: Optional[str] = None,
) -> bool:
    """Fallback delivery via Gmail SMTP when SMTP_EMAIL and SMTP_APP_PASSWORD are set."""
    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"{_brand_name()} <{settings.SMTP_EMAIL}>"
    msg["To"] = to_email
    if text_body:
        msg.attach(MIMEText(text_body, "plain", "utf-8"))
    msg.attach(MIMEText(html_body, "html", "utf-8"))

    try:
        with smtplib.SMTP("smtp.gmail.com", 587, timeout=_EMAIL_TIMEOUT_SECONDS) as server:
            server.ehlo()
            server.starttls()
            server.login(settings.SMTP_EMAIL, settings.SMTP_APP_PASSWORD)
            server.sendmail(settings.SMTP_EMAIL, [to_email], msg.as_string())
        logger.info("Sent email via Gmail SMTP to %s", to_email)
        return True
    except Exception as exc:
        logger.error("Gmail SMTP delivery failed for %s: %s", to_email, exc)
        return False


def _dispatch_email(
    to_email: str,
    subject: str,
    html_body: str,
    text_body: Optional[str] = None,
) -> bool:
    """Deliver email via Resend first, then HTTPS webhook / Gmail SMTP fallback if configured."""
    if _should_use_dev_fallback():
        logger.info("DEV/TEST email stub [%s] -> %s", subject, to_email)
        return True

    if settings.RESEND_API_KEY and _send_via_resend(to_email, subject, html_body, text_body):
        return True

    if settings.EMAIL_WEBHOOK_URL and _send_via_webhook(to_email, subject, html_body, text_body):
        return True

    if settings.SMTP_EMAIL and settings.SMTP_APP_PASSWORD:
        return _send_via_gmail_smtp(to_email, subject, html_body, text_body)

    return False


def send_password_reset_email(to_email: str, token: str) -> bool:
    """Send password reset email with a time-limited reset link."""
    brand = _brand_name()
    safe_brand = html.escape(brand)
    base_url = settings.FRONTEND_URL.rstrip("/")
    reset_link = f"{base_url}/reset-password?token={quote(token, safe='')}"
    safe_link = html.escape(reset_link, quote=True)

    html_body = f"""<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
    <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; border-radius: 12px 12px 0 0; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 24px;">{safe_brand}</h1>
    </div>
    <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px; border: 1px solid #e5e7eb; border-top: none;">
        <h2 style="color: #1f2937; margin-top: 0;">Password Reset Request</h2>
        <p style="color: #4b5563;">You requested to reset your password. Click the button below to create a new password:</p>
        <div style="text-align: center; margin: 30px 0;">
            <a href="{safe_link}" style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">
                Reset Password
            </a>
        </div>
        <p style="color: #6b7280; font-size: 14px;">
            Or copy this link: <br>
            <a href="{safe_link}" style="color: #667eea; word-break: break-all;">{safe_link}</a>
        </p>
        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;">
        <p style="color: #9ca3af; font-size: 13px; margin: 0;">
            This link expires in <strong>1 hour</strong> for security.<br>
            If you didn't request this, please ignore this email.
        </p>
    </div>
</body>
</html>"""

    text_body = (
        f"Password Reset Request - {brand}\n\n"
        "You requested to reset your password. Use this link to create a new password:\n\n"
        f"{reset_link}\n\n"
        "This link expires in 1 hour for security.\n"
        "If you didn't request this, please ignore this email.\n"
    )
    return _dispatch_email(
        to_email=to_email,
        subject=f"Reset Your Password - {brand}",
        html_body=html_body,
        text_body=text_body,
    )


def send_admin_password_reset_email(to_email: str, new_password: str, admin_name: str) -> bool:
    """Send email when an administrator sets a temporary password for a user."""
    brand = _brand_name()
    safe_brand = html.escape(brand)
    safe_admin_name = html.escape(admin_name)
    safe_password = html.escape(new_password)

    html_body = f"""<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
    <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; border-radius: 12px 12px 0 0; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 24px;">{safe_brand}</h1>
    </div>
    <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px; border: 1px solid #e5e7eb; border-top: none;">
        <h2 style="color: #1f2937; margin-top: 0;">Password Reset by Administrator</h2>
        <p style="color: #4b5563;">An administrator (<strong>{safe_admin_name}</strong>) has reset your password.</p>
        <p style="color: #4b5563;">Your new temporary password is:</p>
        <div style="background: #fff; border: 2px solid #667eea; border-radius: 8px; padding: 16px; text-align: center; margin: 20px 0;">
            <code style="font-size: 18px; font-weight: bold; color: #1f2937; letter-spacing: 1px;">{safe_password}</code>
        </div>
        <p style="color: #dc2626; font-weight: 600;">Please log in immediately and change your password.</p>
        <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0;">
        <p style="color: #9ca3af; font-size: 13px; margin: 0;">
            If you didn't expect this, contact your administrator immediately.
        </p>
    </div>
</body>
</html>"""

    text_body = (
        f"Password Reset by Administrator - {brand}\n\n"
        f"An administrator ({admin_name}) has reset your password.\n\n"
        f"Your new temporary password: {new_password}\n\n"
        "Please log in immediately and change your password.\n"
    )
    return _dispatch_email(
        to_email=to_email,
        subject=f"Your Password Has Been Reset by Admin - {brand}",
        html_body=html_body,
        text_body=text_body,
    )


def send_welcome_email(to_email: str, full_name: str) -> bool:
    """Send welcome email on signup."""
    brand = _brand_name()
    safe_brand = html.escape(brand)
    safe_name = html.escape(full_name)
    dashboard_url = html.escape(f"{settings.FRONTEND_URL.rstrip('/')}/dashboard", quote=True)

    html_body = f"""<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
    <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 40px 30px; border-radius: 12px 12px 0 0; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 28px;">Welcome to {safe_brand}!</h1>
    </div>
    <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px; border: 1px solid #e5e7eb; border-top: none;">
        <p style="color: #1f2937; font-size: 18px;">Hi <strong>{safe_name}</strong>,</p>
        <p style="color: #4b5563;">Thanks for joining {safe_brand} - your AI-powered assessment and quiz engine.</p>
        <div style="background: white; border-radius: 8px; padding: 20px; margin: 20px 0; border: 1px solid #e5e7eb;">
            <h3 style="color: #1f2937; margin-top: 0;">What you can do:</h3>
            <ul style="color: #4b5563; padding-left: 20px;">
                <li>Generate quizzes from your documents (PDF, text)</li>
                <li>Practice with AI-powered tutoring</li>
                <li>Track your progress on leaderboards</li>
                <li>Get personalized feedback</li>
            </ul>
        </div>
        <div style="text-align: center; margin: 30px 0;">
            <a href="{dashboard_url}" style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">
                Get Started
            </a>
        </div>
    </div>
</body>
</html>"""

    return _dispatch_email(
        to_email=to_email,
        subject=f"Welcome to {brand}!",
        html_body=html_body,
    )


def send_email_change_verification_email(to_email: str, token: str, full_name: str = "") -> bool:
    """Send verification email when a user requests to update their email address."""
    brand = _brand_name()
    safe_brand = html.escape(brand)
    base_url = settings.FRONTEND_URL.rstrip("/")
    verify_link = f"{base_url}/verify-email?token={quote(token, safe='')}"
    safe_link = html.escape(verify_link, quote=True)
    safe_name = html.escape(full_name or "there")
    safe_token = html.escape(token)

    html_body = f"""<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px;">
    <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 30px; border-radius: 12px 12px 0 0; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 24px;">{safe_brand}</h1>
    </div>
    <div style="background: #f9fafb; padding: 30px; border-radius: 0 0 12px 12px; border: 1px solid #e5e7eb; border-top: none;">
        <h2 style="color: #1f2937; margin-top: 0;">Confirm Your New Email Address</h2>
        <p style="color: #4b5563;">Hi <strong>{safe_name}</strong>, click below to confirm changing your {safe_brand} email address to this address:</p>
        <div style="text-align: center; margin: 28px 0;">
            <a href="{safe_link}" style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 14px 28px; border-radius: 8px; text-decoration: none; font-weight: 600; display: inline-block;">
                Confirm New Email
            </a>
        </div>
        <p style="color: #6b7280; font-size: 14px;">
            Verification token (if prompted in app): <code>{safe_token}</code>
        </p>
        <p style="color: #9ca3af; font-size: 13px; margin: 0;">
            This verification expires in <strong>1 hour</strong>. If you didn't request this change, ignore this email.
        </p>
    </div>
</body>
</html>"""

    text_body = (
        f"Confirm Your New Email Address - {brand}\n\n"
        f"Verify using link: {verify_link}\n\n"
        f"Or use verification token: {token}\n\n"
        "Expires in 1 hour.\n"
    )
    return _dispatch_email(
        to_email=to_email,
        subject=f"Verify Your New Email Address - {brand}",
        html_body=html_body,
        text_body=text_body,
    )
