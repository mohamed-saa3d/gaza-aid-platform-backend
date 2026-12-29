export const renderVerificationHtml = (otp: string) => `<!DOCTYPE html>
<html lang="ar" dir="rtl">
  <body style="font-family: Arial, sans-serif; color: #333; line-height: 1.6;">
    <h2>مؤسسة قدس للإغاثة</h2>
    <p>لإكمال تسجيل حسابك، أدخل الرمز التالي في صفحة تفعيل البريد الإلكتروني خلال 15 دقيقة.</p>
    <p dir="ltr" style="font-size: 28px; font-weight: bold; text-align: center;">${otp}</p>
    <p>لا تشارك الرمز مع أي شخص. إذا لم تطلب إنشاء حساب، تجاهل هذه الرسالة.</p>
    <div lang="en" dir="ltr">
      <p>To finish creating your Quds Relief Foundation account, enter the code above on the verification page within 15 minutes.</p>
      <p>Keep this code private. If you didn't sign up, you can ignore this email.</p>
    </div>
  </body>
</html>`;

export const renderPasswordResetHtml = (otp: string) => `<!DOCTYPE html>
<html>
  <body style="font-family: Arial, sans-serif; color: #333;">
    <h2>Password reset request</h2>
    <p>Use the OTP below to reset your password.</p>
    <p style="font-size: 24px; font-weight: bold; letter-spacing: 4px;">Your password reset OTP is:</p>
    <p style="font-size: 36px; font-weight: bold; letter-spacing: 6px; margin: 16px 0;">${otp}</p>
    <p>This code expires in 1 hour.</p>
    <p>If you did not request this, ignore this email.</p>
    <p>Regards,<br/>Qaza Support Team</p>
  </body>
</html>`;
