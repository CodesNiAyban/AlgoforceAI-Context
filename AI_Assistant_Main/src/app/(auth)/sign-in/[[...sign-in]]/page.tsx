import Login from "./components/login";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Sign In",
  icons: { icon: "/icon.ico" },
};

export default function SignInPage() {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "center",
        alignItems: "center",
        height: "100vh",      // full viewport height
        margin: 0,            // reset default body margins
      }}
    >
      <Login />
    </div>
  );
}
