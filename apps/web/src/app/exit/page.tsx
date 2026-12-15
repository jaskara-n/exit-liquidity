import { redirect } from "next/navigation";

/** The token list now lives on the Wallet tab; each token opens its exit options sheet there. */
export default function ExitPage() {
  redirect("/");
}
