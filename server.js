import "dotenv/config";
import express from "express";
import cors from "cors";
import dns from "dns";
import routes from "./src/routes.js";

dns.setDefaultResultOrder("ipv4first");

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(express.static("public"));
app.use("/", routes);

export default app;

if (!process.env.VERCEL) {
  const port = process.env.PORT || 3000;
  app.listen(port, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${port}`);
  });
}
