import { Hono } from "hono";
import type { AppEnv } from "./middleware/auth";
import { approvalRoutes } from "./routes/approvals";
import { attendanceRoutes } from "./routes/attendance";
import { authRoutes } from "./routes/auth";
import { branchRoutes } from "./routes/branches";
import { customerRoutes } from "./routes/customers";
import { expenseRoutes } from "./routes/expenses";
import { payrollRoutes } from "./routes/payroll";
import { productRoutes } from "./routes/products";
import { purchaseRoutes } from "./routes/purchases";
import { reportRoutes } from "./routes/reports";
import { supplierRoutes } from "./routes/suppliers";
import { transactionRoutes } from "./routes/transactions";

const app = new Hono<AppEnv>();

app.use("/api/*", async (c, next) => {
  const start = Date.now();
  await next();
  console.log(
    JSON.stringify({
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      ms: Date.now() - start,
    })
  );
});

app.onError((err, c) => {
  console.error(JSON.stringify({ error: err.message, stack: err.stack }));
  return c.json({ error: "Terjadi kesalahan pada server." }, 500);
});

app.get("/api/health", (c) => {
  return c.json({ ok: true, service: "mangtani-pos", timezone: "Asia/Jakarta" });
});

app.route("/api/auth", authRoutes);
app.route("/api/attendance", attendanceRoutes);
app.route("/api", approvalRoutes);
app.route("/api", branchRoutes);
app.route("/api/payroll", payrollRoutes);
app.route("/api", productRoutes);
app.route("/api", supplierRoutes);
app.route("/api", purchaseRoutes);
app.route("/api", customerRoutes);
app.route("/api", transactionRoutes);
app.route("/api", expenseRoutes);
app.route("/api", reportRoutes);

export default app;
