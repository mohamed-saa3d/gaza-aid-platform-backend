/**
 * @openapi
 * /api/v1/auth/register:
 *   post:
 *     tags: [Auth]
 *     summary: Request a verification code for a new donor
 *     description: Email is trimmed and lowercased before validation; dots and plus tags are retained. A pending registration stores the submitted data until verification. Restart registration after the pending request expires or exhausts its five attempts, subject to cooldown and IP limits.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, email, password]
 *             properties:
 *               name:
 *                 type: string
 *                 example: Ahmed Ali
 *               email:
 *                 type: string
 *                 format: email
 *                 example: donor@example.com
 *               password:
 *                 type: string
 *                 format: password
 *                 example: StrongPass123
 *               image:
 *                 type: string
 *                 format: uri
 *                 example: https://cdn.example.com/avatar.jpg
 *     responses:
 *       201:
 *         description: Mail accepted by provider; inbox delivery is unconfirmed. Returns data.redirectTo=/verify-otp. No User or login session is created yet. Verify within 15 minutes to create the donor.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiSuccessResponse'
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       409:
 *         $ref: '#/components/responses/Conflict'
 *       502: { description: Mail provider request failed }
 *       503: { description: Required service unavailable }
 *       429: { description: Registration limit or 60-second email cooldown reached }
 */

/**
 * @openapi
 * /api/v1/auth/login:
 *   post:
 *     tags: [Auth]
 *     summary: Log in a donor account
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: donor@example.com
 *               password:
 *                 type: string
 *                 format: password
 *                 example: StrongPass123
 *     responses:
 *       200:
 *         description: Login successful. Sets userAccessToken and userRefreshToken HttpOnly cookies.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean, example: true }
 *                 message: { type: string, example: User logged in successfully }
 *                 data:
 *                   type: object
 *                   properties:
 *                     accessToken: { type: string, example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9... }
 *                     user: { type: object, additionalProperties: true }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       429:
 *         description: At most 15 requests per IP and 10 per normalized email in 3 minutes.
 *       403: { description: Verification required }
 */

/**
 * @openapi
 * /api/v1/auth/user/refresh:
 *   post:
 *     tags: [Auth]
 *     summary: Refresh the user access token using the userRefreshToken cookie
 *     security:
 *       - cookieAuth: []
 *     responses:
 *       200:
 *         description: Replaces both session cookies and invalidates the previous pair.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Access token refreshed successfully
 *                 data:
 *                   type: object
 *                   required: [accessToken]
 *                   properties:
 *                     accessToken:
 *                       type: string
 *                       example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       503: { description: Required service unavailable }
 */

/**
 * @openapi
 * /api/v1/auth/user/logout:
 *   post:
 *     tags: [Auth]
 *     summary: End the current session and clear user cookies
 *     security:
 *       - cookieAuth: []
 *       - bearerAuth: []
 *       - {}
 *     responses:
 *       200:
 *         description: Idempotent logout. Invalid or missing credentials still clear cookies.
 */

/**
 * @openapi
 * /api/v1/auth/verify-email:
 *   post:
 *     tags: [Auth]
 *     summary: Verify a donor email address with a six-digit OTP
 *     description: Email is trimmed and lowercased before validation, retaining dots and plus tags. The code is single-use and bound to the email and verification purpose. Activation and login are separate operations.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, otp]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: donor@example.com
 *               otp:
 *                 type: string
 *                 example: "123456"
 *     responses:
 *       200:
 *         description: Returns data.user with safe donor profile fields. Creates or verifies the eligible donor once; does not start a session or set login cookies. A visitor identity cookie may still be set independently.
 *       400:
 *         description: Invalid request or invalid or expired code
 *       503: { description: Required service unavailable }
 *       429: { description: Five failed attempts invalidate the code. Separate IP quota of five requests in two minutes. }
 */

/**
 * @openapi
 * /api/v1/auth/resend-otp:
 *   post:
 *     tags: [Auth]
 *     summary: Resend an email verification OTP
 *     description: Email is trimmed and lowercased before validation, retaining dots and plus tags. Replaces an eligible pending code after a 60-second cooldown with a new 15-minute version. New registrations that expired or exhausted five attempts must register again; resend cannot reconstruct missing signup data. Existing unverified, nondeleted accounts can request verification separately. Failed replacement delivery does not restore the previous code.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: donor@example.com
 *     responses:
 *       200:
 *         description: Generic acknowledgement with data.redirectTo=/verify-otp; does not prove mail was sent or delivered. Unknown, verified or deleted accounts and expired or exhausted new registrations receive this response without sending when no eligible request exists. No account or login session is created.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ApiSuccessResponse'
 *             example:
 *               success: true
 *               message: If verification is pending, check your inbox
 *               data: { redirectTo: /verify-otp }
 *         headers:
 *           RateLimit-Limit:
 *             description: Maximum requests allowed in the current rate-limit window.
 *             schema: { type: integer }
 *           RateLimit-Remaining:
 *             description: Requests remaining in the current rate-limit window.
 *             schema: { type: integer }
 *           RateLimit-Reset:
 *             description: Seconds remaining before the current rate-limit window resets.
 *             schema: { type: integer }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       429:
 *         description: Cooldown active or five requests per IP in two minutes exhausted.
 *       502: { description: Mail provider request failed }
 *       503: { description: Required service unavailable }
 */

/**
 * @openapi
 * /api/v1/auth/forgot-password:
 *   post:
 *     tags: [Auth]
 *     summary: Request a password reset OTP
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: donor@example.com
 *     responses:
 *       200:
 *         description: Generic acknowledgement for eligible and unknown addresses. Eligible codes expire after 15 minutes.
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       502: { description: Mail provider request failed }
 *       503: { description: Required service unavailable }
 *       429: { description: 60-second cooldown or five requests per IP in two minutes reached }
 */

/**
 * @openapi
 * /api/v1/auth/reset-password:
 *   post:
 *     tags: [Auth]
 *     summary: Reset a donor password using an OTP
 *     description: Use the email from forgot-password. Success invalidates all prior access and refresh sessions.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, otp, newPassword]
 *             properties:
 *               email: { type: string, format: email, example: donor@example.com }
 *               otp:
 *                 type: string
 *                 example: "123456"
 *               newPassword:
 *                 type: string
 *                 format: password
 *                 example: NewStrongPass123
 *     responses:
 *       200:
 *         description: Password reset successfully
 *       400:
 *         description: Invalid request or invalid or expired code
 *       503: { description: Required service unavailable }
 *       429: { description: Five failed attempts invalidate the code. Separate IP quota of five requests in two minutes. }
 *       409: { description: Concurrent account change }
 */

/**
 * @openapi
 * /api/v1/auth/change-password:
 *   post:
 *     tags: [Auth]
 *     summary: Change the authenticated donor password
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [oldPassword, newPassword]
 *             properties:
 *               oldPassword:
 *                 type: string
 *                 format: password
 *                 example: OldStrongPass123
 *               newPassword:
 *                 type: string
 *                 format: password
 *                 example: NewStrongPass123
 *     responses:
 *       200:
 *         description: Password changed. All existing sessions are revoked.
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       409: { description: Concurrent account change }
 */
