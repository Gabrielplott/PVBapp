import { useState } from "react";
import { supabase } from "./supabaseClient";

const campo = {
  width: "100%", border: "1px solid #E8E8E8", borderRadius: 10, padding: "10px 12px", fontSize: 14,
  marginTop: 4, boxSizing: "border-box", fontFamily: "inherit", color: "#53585F", background: "#fff",
};

export default function Login() {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [loading, setLoading] = useState(false);

  async function entrar(e) {
    e.preventDefault();
    setErro("");
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password: senha });
    if (error) setErro("E-mail ou senha incorretos.");
    setLoading(false);
  }

  return (
    <div style={{
      minHeight: "100vh",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: 20,
      background: "url('/marca/padrao-bailarinas.jpg') center / cover",
      fontFamily: "'Montserrat', 'Gotham', -apple-system, sans-serif",
      color: "#53585F",
    }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Montserrat:wght@300;400;500;600;700&display=swap');`}</style>
      <form onSubmit={entrar} style={{
        background: "rgba(245,245,220,.96)",
        borderRadius: "140px 140px 24px 24px",
        boxShadow: "0 10px 40px rgba(83,88,95,.22)",
        padding: "34px 30px 30px",
        width: "100%",
        maxWidth: 360,
      }}>
        <img src="/marca/monograma-pv-azul.png" alt="PV Ballet Clássico" style={{ height: 120, display: "block", margin: "0 auto" }} />
        <p style={{ textAlign: "center", fontSize: 11, fontWeight: 500, letterSpacing: ".22em", textTransform: "uppercase", color: "#7A7F86", margin: "10px 0 24px" }}>
          Paula Venancio
        </p>

        <label style={{ fontSize: 12.5, color: "#7A7F86", fontWeight: 500 }}>E-mail</label>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} style={{ ...campo, marginBottom: 14 }} />

        <label style={{ fontSize: 12.5, color: "#7A7F86", fontWeight: 500 }}>Senha</label>
        <input type="password" required value={senha} onChange={(e) => setSenha(e.target.value)} style={{ ...campo, marginBottom: 18 }} />

        {erro && <div style={{ color: "#A24E6E", fontSize: 13, marginBottom: 14 }}>{erro}</div>}

        <button
          type="submit" disabled={loading}
          style={{ width: "100%", background: "#5A7646", color: "#fff", border: "none", borderRadius: 999, padding: "12px", fontSize: 14, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" }}
        >
          {loading ? "Entrando..." : "Entrar"}
        </button>
      </form>
    </div>
  );
}
