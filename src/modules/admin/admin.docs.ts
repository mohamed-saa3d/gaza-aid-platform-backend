/**
 * @openapi
 * /api/v1/admin/login:
 *   post:
 *     tags: [Admin]
 *     summary: Log in an administrator
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email: { type: string, format: email, example: admin@example.com }
 *               password: { type: string, format: password, example: AdminPass123 }
 *     responses:
 *       200:
 *         description: Admin logged in successfully. Sets adminAccessToken and adminRefreshToken HttpOnly cookies.
 *         content:
 *           application/json:
 *             example: { success: true, message: Admin logged in successfully, data: { accessToken: eyJhbGciOi..., admin: { id: 65f000000000000000000001, email: admin@example.com, role: ADMIN } } }
 *       400: { description: Validation failed, content: { application/json: { example: { success: false, message: Invalid email address } } } }
 *       401: { description: Invalid credentials }
 *       403: { description: Inactive account }
 *       429: { description: Login limit exceeded }
 */

/**
 * @openapi
 * /api/v1/admin/profile:
 *   get:
 *     tags: [Admin]
 *     summary: Get the authenticated administrator profile
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Admin profile fetched successfully }
 *       401: { description: Invalid or missing authentication token }
 *       404: { description: Admin was not found }
 */

/**
 * @openapi
 * /api/v1/admin/refresh:
 *   post:
 *     tags: [Admin]
 *     summary: Replace both admin session cookies and invalidate the previous pair
 *     security: [{ adminRefreshCookie: [] }]
 *     responses:
 *       200:
 *         description: New access token and rotated cookies
 *         content:
 *           application/json:
 *             example: { success: true, message: Access token refreshed successfully, data: { accessToken: eyJhbGciOi... } }
 *       401: { description: Invalid session or inactive administrator }
 *       429: { description: Rate limit reached }
 *       503: { description: Session store unavailable }
 * /api/v1/admin/logout:
 *   post:
 *     tags: [Admin]
 *     summary: End the current administrator session and clear admin cookies
 *     security: [{ adminRefreshCookie: [] }, { bearerAuth: [] }, {}]
 *     responses:
 *       200: { description: Idempotent logout }
 */
