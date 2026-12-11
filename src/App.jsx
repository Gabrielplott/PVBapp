import { useState, useEffect } from "react";
import { supabase } from "./supabaseClient";
import { storage } from "./storage";
import Login from "./Login";
import { PLANOS, planoInfo } from "./planos";
import { gerarEBaixarContrato, enviarContratoAutentique, consultarContratoAutentique } from "./contrato";

const DIAS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

const MODALIDADES = ["PVB", "Maple", "Particular"];
// cor de cada escola, tirada do manual da marca (faixa lateral dos cartões)
const COR_MODALIDADE = { PVB: "#8394AB", Maple: "#7E9E65", Particular: "#EAAFC5" };
function faixaModalidade(m) {
  return { borderLeft: `6px solid ${COR_MODALIDADE[m || "PVB"] || "#8394AB"}` };
}

// ---------- máscaras de digitação ----------
function soDigitos(v) {
  return String(v || "").replace(/\D/g, "");
}

// (79) 98802-4021 ou (79) 3211-4021 — digita só os números
function mascaraTelefone(v) {
  let d = soDigitos(v);
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2); // tira o +55 se colarem com DDI
  d = d.slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : "";
  const ddd = d.slice(0, 2);
  const resto = d.slice(2);
  if (resto.length <= 4) return `(${ddd}) ${resto}`;
  if (d.length === 11) return `(${ddd}) ${resto.slice(0, 5)}-${resto.slice(5)}`;
  return `(${ddd}) ${resto.slice(0, 4)}-${resto.slice(4)}`;
}

// 000.000.000-00
function mascaraCPF(v) {
  const d = soDigitos(v).slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

// link de WhatsApp a partir do telefone salvo
function linkWhatsApp(tel) {
  let d = soDigitos(tel);
  if (!d) return null;
  if (!d.startsWith("55")) d = "55" + d;
  return `https://wa.me/${d}`;
}

// "2026-10-05" -> "Segunda" (ou null se for domingo)
const NOMES_DIA_SEMANA = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
function diaDaSemana(iso) {
  if (!iso) return null;
  const [a, m, d] = iso.split("-").map(Number);
  return NOMES_DIA_SEMANA[new Date(a, m - 1, d).getDay()];
}

function isoLocal(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// próximas N datas em que a turma tem aula (a partir de hoje)
function proximasDatasDaTurma(turma, n = 6) {
  if (!turma) return [];
  const dias = (turma.horarios || []).map((h) => h.dia);
  const res = [];
  const cur = new Date();
  for (let i = 0; i < 60 && res.length < n; i++) {
    const iso = isoLocal(cur);
    if (dias.includes(diaDaSemana(iso))) res.push(iso);
    cur.setDate(cur.getDate() + 1);
  }
  return res;
}

// diferença em meses entre duas strings "YYYY-MM" (b - a)
function diffMeses(mesA, mesB) {
  const [anoA, mA] = mesA.split("-").map(Number);
  const [anoB, mB] = mesB.split("-").map(Number);
  return (anoB - anoA) * 12 + (mB - mA);
}

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// converte config antiga (sem separação por modalidade/escola) para o novo formato
// (valoresPorModalidade: { PVB: { mensal: {1,2,3,4}, trimestral: {...}, semestral: {...} }, Maple: {...}, Particular: {...} })
function migrarConfig(cfg) {
  if (!cfg) return { diaVencimento: 10, valoresPorModalidade: {} };
  if (cfg.valoresPorModalidade) return cfg;
  // config antiga tinha um único conjunto de valores (valoresPorPlano), usado por todas as
  // modalidades — migra esses valores pra dentro da PVB e deixa Maple/Particular em branco
  // pra serem configurados.
  if (cfg.valoresPorPlano) {
    return { diaVencimento: cfg.diaVencimento || 10, valoresPorModalidade: { PVB: cfg.valoresPorPlano } };
  }
  if (cfg.valoresPorDias) {
    return { diaVencimento: cfg.diaVencimento || 10, valoresPorModalidade: { PVB: { mensal: cfg.valoresPorDias } } };
  }
  return { diaVencimento: cfg.diaVencimento || 10, valoresPorModalidade: {} };
}

function calcIdade(dataNasc) {
  if (!dataNasc) return null;
  const hoje = new Date();
  const nasc = new Date(dataNasc + "T00:00:00");
  let idade = hoje.getFullYear() - nasc.getFullYear();
  const m = hoje.getMonth() - nasc.getMonth();
  if (m < 0 || (m === 0 && hoje.getDate() < nasc.getDate())) idade--;
  return idade;
}

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = carregando, null = deslogado

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => listener.subscription.unsubscribe();
  }, []);

  if (session === undefined) {
    return <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", color: "#A7AAAF", fontFamily: "sans-serif" }}>Carregando...</div>;
  }

  if (!session) {
    return <Login onLogin={() => {}} />;
  }

  return <EstudioApp onSair={() => supabase.auth.signOut()} />;
}

function EstudioApp({ onSair }) {
  const [tab, setTab] = useState("turmas");
  const [turmas, setTurmas] = useState([]);
  const [alunas, setAlunas] = useState([]);
  const [presencas, setPresencas] = useState([]);
  const [pagamentos, setPagamentosState] = useState([]);
  const [contratos, setContratosState] = useState([]);
  const [experimentais, setExperimentaisState] = useState([]);
  const [alunaPrefill, setAlunaPrefill] = useState(null); // dados vindos de uma aula experimental
  const [despesas, setDespesasState] = useState([]);
  const [despesasFixas, setDespesasFixasState] = useState([]);
  const [config, setConfigState] = useState({ diaVencimento: 10, valoresPorModalidade: {} });
  const [loading, setLoading] = useState(true);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    (async () => {
      try {
        const t = await storage.get("turmas");
        setTurmas(t ? JSON.parse(t.value) : []);
      } catch {
        setTurmas([]);
      }
      try {
        const a = await storage.get("alunas");
        setAlunas(a ? JSON.parse(a.value) : []);
      } catch {
        setAlunas([]);
      }
      try {
        const p = await storage.get("presencas");
        setPresencas(p ? JSON.parse(p.value) : []);
      } catch {
        setPresencas([]);
      }
      try {
        const pg = await storage.get("pagamentos");
        setPagamentosState(pg ? JSON.parse(pg.value) : []);
      } catch {
        setPagamentosState([]);
      }
      try {
        const c = await storage.get("contratos");
        setContratosState(c ? JSON.parse(c.value) : []);
      } catch {
        setContratosState([]);
      }
      try {
        const ex = await storage.get("experimentais");
        setExperimentaisState(ex ? JSON.parse(ex.value) : []);
      } catch {
        setExperimentaisState([]);
      }
      try {
        const d = await storage.get("despesas");
        setDespesasState(d ? JSON.parse(d.value) : []);
      } catch {
        setDespesasState([]);
      }
      try {
        const df = await storage.get("despesasFixas");
        setDespesasFixasState(df ? JSON.parse(df.value) : []);
      } catch {
        setDespesasFixasState([]);
      }
      try {
        const cfg = await storage.get("config");
        setConfigState(cfg ? migrarConfig(JSON.parse(cfg.value)) : { diaVencimento: 10, valoresPorModalidade: {} });
      } catch {
        setConfigState({ diaVencimento: 10, valoresPorModalidade: {} });
      }
      setLoading(false);
    })();
  }, []);

  async function persist(key, value, setter) {
    setter(value);
    try {
      const res = await storage.set(key, JSON.stringify(value));
      if (!res) setSaveError("Não foi possível salvar. Tente novamente.");
      else setSaveError("");
    } catch {
      setSaveError("Não foi possível salvar. Tente novamente.");
    }
  }

  return (
    <div style={{
      fontFamily: "'Montserrat', 'Gotham', -apple-system, sans-serif",
      background: "#FBFBF2",
      minHeight: "100vh",
      color: "#53585F",
      padding: "0",
      display: "flex",
      flexDirection: "column",
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Montserrat:wght@300;400;500;600;700&display=swap');
        * { box-sizing: border-box; font-family: 'Montserrat', 'Gotham', -apple-system, sans-serif; }
        .display { font-family: 'Montserrat', 'Gotham', sans-serif; }
        h2.display {
          font-size: 24px !important; font-weight: 300 !important; color: #53585F;
          display: flex; align-items: center;
        }
        /* bolinhas com as cores do manual da marca */
        h2.display::before {
          content: ""; width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0;
          background: #EAAFC5; box-shadow: 11px 0 0 #ECCC85, 22px 0 0 #7E9E65, 33px 0 0 #8394AB;
          margin-right: 46px;
        }
        input, select {
          font-family: 'Montserrat', sans-serif;
          border: 1px solid #E8E8E8;
          border-radius: 10px;
          padding: 9px 11px;
          font-size: 14px;
          background: #fff;
          color: #53585F;
          width: 100%;
        }
        input:focus, select:focus {
          outline: 2px solid #7E9E65;
          outline-offset: 1px;
          border-color: #7E9E65;
        }
        label { font-size: 12.5px; color: #7A7F86; font-weight: 500; display: block; margin-bottom: 4px; }
        button { cursor: pointer; font-family: 'Montserrat', sans-serif; }
        .btn-primary {
          background: #5A7646; color: #fff; border: none; border-radius: 999px;
          padding: 10px 20px; font-size: 13.5px; font-weight: 600;
        }
        .btn-primary:hover { background: #4A6339; }
        .btn-ghost {
          background: #fff; border: 1px solid #E8E8E8; border-radius: 999px;
          padding: 8px 14px; font-size: 13px; color: #7A7F86; font-weight: 500;
        }
        .btn-ghost:hover { border-color: #5A7646; color: #5A7646; }
        .btn-text {
          background: none; border: none; font-size: 13px; font-weight: 500; padding: 4px 8px;
        }
        .card {
          background: #fff; border: 1px solid #E8E8E8; border-radius: 16px; padding: 18px;
        }
        .topo-marca {
          position: relative; height: 250px;
          background: url("/marca/padrao-bailarinas.jpg") center 30% / cover;
        }
        .topo-marca::after {
          content: ""; position: absolute; inset: 0;
          background: linear-gradient(180deg, rgba(251,251,242,0) 55%, #FBFBF2 100%);
        }
        .medalhao {
          position: absolute; z-index: 1; left: 50%; top: 26px; transform: translateX(-50%);
          background: rgba(245,245,220,.94); border-radius: 120px 120px 24px 24px;
          padding: 26px 34px 18px; text-align: center; box-shadow: 0 8px 30px rgba(83,88,95,.18);
        }
        .medalhao img { height: 118px; display: block; margin: 0 auto; }
        .medalhao small {
          display: block; margin-top: 8px; font-size: 10.5px; font-weight: 500;
          letter-spacing: .22em; text-transform: uppercase; color: #7A7F86;
        }
        .btn-sair {
          position: absolute; z-index: 1; right: 20px; top: 16px; background: rgba(255,255,255,.85);
          border: none; border-radius: 999px; padding: 7px 16px; font-size: 12.5px; color: #7A7F86;
        }
        .abas {
          max-width: 960px; width: 100%; margin: -24px auto 0; position: relative; z-index: 2;
          padding: 0 24px; display: flex; gap: 6px; flex-wrap: wrap; justify-content: center;
        }
        .abas button {
          border: none; border-radius: 999px; padding: 9px 16px; font-size: 13px; font-weight: 500;
          background: #fff; color: #53585F; box-shadow: 0 1px 3px rgba(83,88,95,.12);
        }
        .abas button.ativa { background: #5A7646; color: #fff; font-weight: 600; }
        .rodape-marca {
          height: 120px; margin-top: auto; position: relative;
          background: url("/marca/padrao-flores.jpg") center / cover;
        }
        .rodape-marca::before {
          content: ""; position: absolute; inset: 0;
          background: linear-gradient(180deg, #FBFBF2 0%, rgba(251,251,242,.15) 100%);
        }
        @media (max-width: 640px) {
          .grid-2 { grid-template-columns: 1fr !important; }
          .grid-4 { grid-template-columns: 1fr 1fr !important; }
          .topo-marca { height: 210px; }
          .medalhao { padding: 20px 24px 14px; }
          .medalhao img { height: 92px; }
        }
      `}</style>

      <header className="topo-marca">
        <div className="medalhao">
          <img src="/marca/monograma-pv-azul.png" alt="PV Ballet Clássico" />
          <small>Paula Venancio</small>
        </div>
        <button className="btn-sair" onClick={onSair}>Sair</button>
      </header>

      <nav className="abas">
        {[
          { id: "turmas", label: `Turmas (${turmas.length})` },
          { id: "alunas", label: `Alunas (${alunas.length})` },
          { id: "presencas", label: "Presenças" },
          { id: "experimentais", label: "Experimentais" },
          { id: "pagamentos", label: "Pagamentos" },
          { id: "contratos", label: "Contratos" },
          { id: "financeiro", label: "Financeiro" },
        ].map((t) => (
          <button key={t.id} className={tab === t.id ? "ativa" : ""} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>

      <main style={{ maxWidth: 960, width: "100%", margin: "0 auto", padding: "30px 24px 40px" }}>
        {saveError && (
          <div style={{ background: "#FBEEF3", color: "#A24E6E", padding: "10px 14px", borderRadius: 8, fontSize: 13, marginBottom: 16 }}>
            {saveError}
          </div>
        )}
        {loading ? (
          <p style={{ color: "#A7AAAF", fontSize: 14 }}>Carregando dados...</p>
        ) : tab === "turmas" ? (
          <TurmasView turmas={turmas} setTurmas={(v) => persist("turmas", v, setTurmas)} alunas={alunas} setAlunas={(v) => persist("alunas", v, setAlunas)} />
        ) : tab === "alunas" ? (
          <AlunasView
            alunas={alunas}
            setAlunas={(v) => persist("alunas", v, setAlunas)}
            turmas={turmas}
            prefill={alunaPrefill}
            onPrefillConcluido={(novaAlunaId) => {
              if (novaAlunaId && alunaPrefill?.experimentalId) {
                persist(
                  "experimentais",
                  experimentais.map((e) => (e.id === alunaPrefill.experimentalId ? { ...e, alunaId: novaAlunaId, matriculadaEm: hojeISO() } : e)),
                  setExperimentaisState
                );
              }
              setAlunaPrefill(null);
            }}
          />
        ) : tab === "presencas" ? (
          <PresencasView
            turmas={turmas}
            alunas={alunas}
            presencas={presencas}
            setPresencas={(v) => persist("presencas", v, setPresencas)}
            experimentais={experimentais}
          />
        ) : tab === "experimentais" ? (
          <ExperimentaisView
            turmas={turmas}
            alunas={alunas}
            presencas={presencas}
            experimentais={experimentais}
            setExperimentais={(v) => persist("experimentais", v, setExperimentaisState)}
            onCadastrarAluna={(exp) => {
              setAlunaPrefill({
                experimentalId: exp.id,
                nome: exp.nomeAluna,
                responsavel: exp.responsavel,
                contato: exp.contato,
                turmaId: exp.turmaId,
                diasFrequenta: exp.dia ? [exp.dia] : [],
              });
              setTab("alunas");
            }}
          />
        ) : tab === "pagamentos" ? (
          <PagamentosView
            alunas={alunas}
            turmas={turmas}
            pagamentos={pagamentos}
            setPagamentos={(v) => persist("pagamentos", v, setPagamentosState)}
            config={config}
            setConfig={(v) => persist("config", v, setConfigState)}
          />
        ) : tab === "contratos" ? (
          <ContratosView
            alunas={alunas}
            turmas={turmas}
            contratos={contratos}
            setContratos={(v) => persist("contratos", v, setContratosState)}
          />
        ) : (
          <FinanceiroView
            alunas={alunas}
            turmas={turmas}
            pagamentos={pagamentos}
            despesas={despesas}
            setDespesas={(v) => persist("despesas", v, setDespesasState)}
            despesasFixas={despesasFixas}
            setDespesasFixas={(v) => persist("despesasFixas", v, setDespesasFixasState)}
          />
        )}
      </main>
      <footer className="rodape-marca" />
    </div>
  );
}

function TurmasView({ turmas, setTurmas, alunas, setAlunas }) {
  const [showForm, setShowForm] = useState(false);
  const [abertaId, setAbertaId] = useState(null);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(emptyTurma());
  const [filtroModalidade, setFiltroModalidade] = useState("");

  function emptyTurma() {
    return { nome: "", faixaEtaria: "", horarios: [{ dia: DIAS[0], horario: "" }], professora: "", capacidade: "", modalidade: "PVB" };
  }

  function openNew() {
    setForm(emptyTurma());
    setEditId(null);
    setShowForm(true);
  }

  function openEdit(t) {
    setForm({
      nome: t.nome,
      faixaEtaria: t.faixaEtaria,
      horarios: t.horarios && t.horarios.length ? t.horarios : [{ dia: DIAS[0], horario: "" }],
      professora: t.professora,
      capacidade: t.capacidade,
      modalidade: t.modalidade || "PVB",
    });
    setEditId(t.id);
    setShowForm(true);
  }

  function addHorario() {
    setForm({ ...form, horarios: [...form.horarios, { dia: DIAS[0], horario: "" }] });
  }

  function removeHorario(idx) {
    if (form.horarios.length <= 1) return;
    setForm({ ...form, horarios: form.horarios.filter((_, i) => i !== idx) });
  }

  function updateHorario(idx, field, value) {
    const novos = form.horarios.map((h, i) => (i === idx ? { ...h, [field]: value } : h));
    setForm({ ...form, horarios: novos });
  }

  function save() {
    if (!form.nome.trim()) return;
    if (editId) {
      setTurmas(turmas.map((t) => (t.id === editId ? { ...t, ...form } : t)));
      // remove dias regulares de alunas que não existem mais nesta turma
      const diasValidos = form.horarios.map((h) => h.dia);
      // (ajuste de alunas fica a cargo da tela de Alunas ao reabrir o cadastro)
    } else {
      setTurmas([...turmas, { id: uid(), ...form }]);
    }
    setShowForm(false);
  }

  function remove(id) {
    const vinculadas = alunas.filter((a) => a.turmaId === id).length;
    if (vinculadas > 0) {
      if (!window.confirm(`${vinculadas} aluna(s) estão nessa turma. Remover mesmo assim?`)) return;
    }
    setTurmas(turmas.filter((t) => t.id !== id));
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <h2 className="display" style={{ fontSize: 18, margin: 0 }}>Turmas</h2>
        {!showForm && <button className="btn-primary" onClick={openNew}>+ Nova turma</button>}
      </div>

      {showForm && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label>Nome da turma</label>
              <input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Ex.: Baby Class A" />
            </div>
            <div>
              <label>Faixa etária</label>
              <input value={form.faixaEtaria} onChange={(e) => setForm({ ...form, faixaEtaria: e.target.value })} placeholder="Ex.: 4 a 6 anos" />
            </div>
            <div>
              <label>Professora</label>
              <input value={form.professora} onChange={(e) => setForm({ ...form, professora: e.target.value })} placeholder="Nome da professora" />
            </div>
            <div>
              <label>Capacidade máxima (por sessão)</label>
              <input type="number" min="1" value={form.capacidade} onChange={(e) => setForm({ ...form, capacidade: e.target.value })} placeholder="Ex.: 12" />
            </div>
            <div>
              <label>Modalidade</label>
              <select value={form.modalidade} onChange={(e) => setForm({ ...form, modalidade: e.target.value })}>
                {MODALIDADES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
          </div>

          <div style={{ marginTop: 16 }}>
            <label>Dias e horários desta turma</label>
            <div style={{ display: "grid", gap: 8 }}>
              {form.horarios.map((h, idx) => (
                <div key={idx} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <select style={{ maxWidth: 140 }} value={h.dia} onChange={(e) => updateHorario(idx, "dia", e.target.value)}>
                    {DIAS.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                  <input value={h.horario} onChange={(e) => updateHorario(idx, "horario", e.target.value)} placeholder="Ex.: 15h às 16h" />
                  {form.horarios.length > 1 && (
                    <button className="btn-text" style={{ color: "#A24E6E", flexShrink: 0 }} onClick={() => removeHorario(idx)}>Remover</button>
                  )}
                </div>
              ))}
            </div>
            <button className="btn-ghost" style={{ marginTop: 8 }} onClick={addHorario}>+ Adicionar outro dia</button>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button className="btn-primary" onClick={save}>{editId ? "Salvar alterações" : "Adicionar turma"}</button>
            <button className="btn-ghost" onClick={() => setShowForm(false)}>Cancelar</button>
          </div>
        </div>
      )}

      {turmas.length > 0 && (
        <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
          {["", ...MODALIDADES].map((m) => (
            <button
              key={m || "todas"}
              onClick={() => setFiltroModalidade(m)}
              style={{
                border: "none", borderRadius: 20, padding: "6px 14px", fontSize: 13, fontWeight: 600,
                background: filtroModalidade === m ? "#53585F" : "#EFEFE4",
                color: filtroModalidade === m ? "#fff" : "#7A7F86",
              }}
            >
              {m || "Todas"}
            </button>
          ))}
        </div>
      )}

      {turmas.length === 0 && !showForm ? (
        <EmptyState text="Nenhuma turma cadastrada ainda. Comece adicionando a primeira." />
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {turmas.filter((t) => !filtroModalidade || (t.modalidade || "PVB") === filtroModalidade).map((t) => {
            const horarios = t.horarios || [];
            const aberta = abertaId === t.id;
            const totalAlunas = alunas.filter((a) => a.turmaId === t.id).length;
            return (
              <div key={t.id} className="card" style={faixaModalidade(t.modalidade)}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <div style={{ cursor: "pointer", flex: 1 }} onClick={() => setAbertaId(aberta ? null : t.id)} title="Clique para ver as alunas">
                  <div style={{ fontWeight: 600, fontSize: 15, display: "flex", alignItems: "center", gap: 8 }}>
                    {t.nome}
                    <span style={{ fontSize: 11, fontWeight: 600, background: "#EFEFE4", color: "#5A7646", borderRadius: 20, padding: "2px 9px" }}>
                      {t.modalidade || "PVB"}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: "#7A7F86", marginTop: 3 }}>
                    {t.faixaEtaria && `${t.faixaEtaria} · `}
                    {horarios.map((h) => `${h.dia}${h.horario ? ` ${h.horario}` : ""}`).join(" · ")}
                    {t.professora && ` · Prof. ${t.professora}`}
                  </div>
                  <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 6 }}>
                    {horarios.map((h) => {
                      const count = alunas.filter((a) => a.turmaId === t.id && (a.diasFrequenta || []).includes(h.dia)).length;
                      const lotado = t.capacidade && count >= Number(t.capacidade);
                      return (
                        <span key={h.dia} style={{ fontSize: 12.5, color: lotado ? "#A24E6E" : "#A7AAAF" }}>
                          {h.dia}: {count}{t.capacidade ? `/${t.capacidade}` : ""}{lotado ? " · cheia" : ""}
                        </span>
                      );
                    })}
                  </div>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: "#5A7646", marginTop: 8 }}>
                    {aberta ? "▾ Esconder alunas" : `▸ Ver alunas (${totalAlunas})`}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 4 }}>
                  <button className="btn-text" style={{ color: "#7A7F86" }} onClick={() => openEdit(t)}>Editar</button>
                  <button className="btn-text" style={{ color: "#A24E6E" }} onClick={() => remove(t.id)}>Remover</button>
                </div>
              </div>
              {aberta && <AlunasDaTurma turma={t} turmas={turmas} alunas={alunas} setAlunas={setAlunas} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ordena alunas: "alfabetica" (A-Z) ou "recentes" (última matriculada primeiro).
// Alunas novas sempre entram no fim da lista salva, então a posição nela é a ordem de matrícula.
function ordenarAlunas(lista, modo, todasAlunas) {
  const copia = [...lista];
  if (modo === "recentes") {
    const pos = new Map(todasAlunas.map((a, i) => [a.id, i]));
    return copia.sort((a, b) => (pos.get(b.id) ?? -1) - (pos.get(a.id) ?? -1));
  }
  return copia.sort((a, b) => (a.nome || "").localeCompare(b.nome || "", "pt-BR", { sensitivity: "base" }));
}

function OrdemToggle({ ordem, setOrdem }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
      <span style={{ fontSize: 12.5, color: "#A7AAAF" }}>Ordem:</span>
      {[
        { id: "alfabetica", label: "A–Z" },
        { id: "recentes", label: "Últimas matriculadas" },
      ].map((o) => (
        <button
          key={o.id}
          onClick={() => setOrdem(o.id)}
          style={{
            border: "1px solid " + (ordem === o.id ? "#5A7646" : "#E8E8E8"), borderRadius: 20, padding: "5px 12px", fontSize: 12.5, fontWeight: 600,
            background: ordem === o.id ? "#FBEEF3" : "#fff",
            color: ordem === o.id ? "#5A7646" : "#7A7F86",
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function AlunasDaTurma({ turma, turmas, alunas, setAlunas }) {
  const [trocandoId, setTrocandoId] = useState(null);
  const [novaTurmaId, setNovaTurmaId] = useState("");
  const [novosDias, setNovosDias] = useState([]);
  const [erro, setErro] = useState("");

  const daTurma = ordenarAlunas(alunas.filter((a) => a.turmaId === turma.id), "alfabetica", alunas);
  const turmaDestino = turmas.find((t) => t.id === novaTurmaId);
  const diasDestino = turmaDestino ? (turmaDestino.horarios || []).map((h) => h.dia) : [];

  function abrirTroca(a) {
    setTrocandoId(a.id);
    setNovaTurmaId("");
    setNovosDias([]);
    setErro("");
  }

  function escolherTurma(id) {
    const t = turmas.find((x) => x.id === id);
    const dias = t ? (t.horarios || []).map((h) => h.dia) : [];
    const aluna = alunas.find((a) => a.id === trocandoId);
    setNovaTurmaId(id);
    setNovosDias(dias.length === 1 ? dias : (aluna?.diasFrequenta || []).filter((d) => dias.includes(d)));
    setErro("");
  }

  function toggleDia(dia) {
    if (!novosDias.includes(dia) && novosDias.length >= 4) return;
    setNovosDias(novosDias.includes(dia) ? novosDias.filter((d) => d !== dia) : [...novosDias, dia]);
  }

  function confirmarTroca() {
    if (!novaTurmaId) return setErro("Escolha a nova turma.");
    if (diasDestino.length > 0 && novosDias.length === 0) return setErro("Marque pelo menos um dia que ela vai frequentar.");
    setAlunas(alunas.map((a) => (a.id === trocandoId ? { ...a, turmaId: novaTurmaId, diasFrequenta: novosDias } : a)));
    setTrocandoId(null);
  }

  return (
    <div style={{ marginTop: 14, borderTop: "1px solid #EFEFE4", paddingTop: 12 }}>
      {daTurma.length === 0 ? (
        <p style={{ fontSize: 13, color: "#A7AAAF", margin: 0 }}>Nenhuma aluna matriculada nesta turma.</p>
      ) : (
        <div style={{ display: "grid", gap: 6 }}>
          {daTurma.map((a) => {
            const idade = calcIdade(a.dataNascimento);
            const trocando = trocandoId === a.id;
            return (
              <div key={a.id} style={{ background: "#FBFBF2", borderRadius: 8, padding: "8px 12px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 600 }}>
                      {a.nome}{idade !== null && <span style={{ fontWeight: 400, color: "#A7AAAF" }}> · {idade} anos</span>}
                    </div>
                    <div style={{ fontSize: 12.5, color: "#7A7F86" }}>
                      {(a.diasFrequenta || []).length ? a.diasFrequenta.join(" e ") : "Sem dia definido"}
                      {a.responsavel && ` · Resp.: ${a.responsavel}`}
                    </div>
                  </div>
                  {!trocando && (
                    <button className="btn-text" style={{ color: "#5A7646", flexShrink: 0 }} onClick={() => abrirTroca(a)}>Trocar turma</button>
                  )}
                </div>
                {trocando && (
                  <div style={{ marginTop: 10 }}>
                    <label>Nova turma</label>
                    <select value={novaTurmaId} onChange={(e) => escolherTurma(e.target.value)}>
                      <option value="">Selecione a nova turma</option>
                      {turmas.filter((t) => t.id !== turma.id).map((t) => (
                        <option key={t.id} value={t.id}>
                          [{t.modalidade || "PVB"}] {t.nome} · {(t.horarios || []).map((h) => h.dia).join(" e ")}
                        </option>
                      ))}
                    </select>
                    {turmaDestino && diasDestino.length > 1 && (
                      <div style={{ marginTop: 10 }}>
                        <label>Dias que ela vai frequentar</label>
                        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                          {(turmaDestino.horarios || []).map((h) => (
                            <label key={h.dia} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13.5, color: "#53585F", fontWeight: 400 }}>
                              <input type="checkbox" style={{ width: "auto" }} checked={novosDias.includes(h.dia)} onChange={() => toggleDia(h.dia)} />
                              {h.dia}{h.horario ? ` (${h.horario})` : ""}
                            </label>
                          ))}
                        </div>
                      </div>
                    )}
                    {erro && <div style={{ fontSize: 12.5, color: "#A24E6E", marginTop: 8 }}>{erro}</div>}
                    <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                      <button className="btn-primary" style={{ padding: "8px 14px", fontSize: 13 }} onClick={confirmarTroca}>Confirmar troca</button>
                      <button className="btn-ghost" onClick={() => setTrocandoId(null)}>Cancelar</button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function turmaSelecionadaHorarios(turmas, turmaId) {
  const t = turmas.find((t) => t.id === turmaId);
  return t ? (t.horarios || []) : [];
}

function AlunasView({ alunas, setAlunas, turmas, prefill, onPrefillConcluido }) {
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState(null);
  const [filtroTurma, setFiltroTurma] = useState("");
  const [filtroModalidade, setFiltroModalidade] = useState("");
  const [busca, setBusca] = useState("");
  const [ordem, setOrdem] = useState("alfabetica");
  const [form, setForm] = useState(emptyAluna());
  const [vindoDeExperimental, setVindoDeExperimental] = useState(false);

  // abre o formulário já preenchido quando vem da aba Experimentais
  useEffect(() => {
    if (!prefill) return;
    const { experimentalId, ...dados } = prefill;
    setForm({ ...emptyAluna(), ...dados });
    setEditId(null);
    setVindoDeExperimental(true);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);

  function fecharForm() {
    setShowForm(false);
    if (vindoDeExperimental) {
      setVindoDeExperimental(false);
      onPrefillConcluido?.(null);
    }
  }

  function emptyAluna() {
    return { nome: "", responsavel: "", contato: "", email: "", cpfResponsavel: "", endereco: "", dataNascimento: "", turmaId: "", diasFrequenta: [], desconto: "", descontoMotivo: "", plano: "mensal", tamanhoCollant: "", tamanhoSapatilha: "" };
  }

  function openNew() {
    setForm(emptyAluna());
    setEditId(null);
    setShowForm(true);
  }

  function openEdit(a) {
    setForm({
      nome: a.nome,
      responsavel: a.responsavel,
      contato: a.contato,
      email: a.email || "",
      cpfResponsavel: a.cpfResponsavel || "",
      endereco: a.endereco || "",
      dataNascimento: a.dataNascimento,
      turmaId: a.turmaId,
      diasFrequenta: a.diasFrequenta || [],
      desconto: a.desconto || "",
      descontoMotivo: a.descontoMotivo || "",
      plano: a.plano || "mensal",
      tamanhoCollant: a.tamanhoCollant || "",
      tamanhoSapatilha: a.tamanhoSapatilha || "",
    });
    setEditId(a.id);
    setShowForm(true);
  }

  function toggleDia(dia) {
    const atual = form.diasFrequenta || [];
    if (!atual.includes(dia) && atual.length >= 4) return;
    const novo = atual.includes(dia) ? atual.filter((d) => d !== dia) : [...atual, dia];
    setForm({ ...form, diasFrequenta: novo });
  }

  function selecionarTurma(turmaId) {
    const turma = turmas.find((t) => t.id === turmaId);
    const diasDaTurma = turma ? (turma.horarios || []).map((h) => h.dia) : [];
    // ao trocar de turma, mantém só os dias que existem na nova turma; se só tem 1 dia, marca automaticamente
    setForm({
      ...form,
      turmaId,
      diasFrequenta: diasDaTurma.length === 1 ? diasDaTurma : (form.diasFrequenta || []).filter((d) => diasDaTurma.includes(d)),
    });
  }

  function save() {
    if (!form.nome.trim()) return;
    if (editId) {
      setAlunas(alunas.map((a) => (a.id === editId ? { ...a, ...form } : a)));
    } else {
      const novaId = uid();
      setAlunas([...alunas, { id: novaId, ...form, matriculadaEm: hojeISO() }]);
      if (vindoDeExperimental) {
        setVindoDeExperimental(false);
        onPrefillConcluido?.(novaId);
      }
    }
    setShowForm(false);
  }

  function remove(id) {
    if (!window.confirm("Remover esta aluna do cadastro?")) return;
    setAlunas(alunas.filter((a) => a.id !== id));
  }

  async function handleGerarContrato(aluna, turma) {
    if (!aluna.responsavel || !aluna.endereco) {
      if (!window.confirm("Faltam dados da contratante (nome do responsável e/ou endereço). Gerar o contrato mesmo assim, com esses campos em branco?")) {
        return;
      }
    }
    try {
      await gerarEBaixarContrato(aluna, turma);
    } catch (err) {
      window.alert("Não foi possível gerar o contrato: " + err.message);
    }
  }

  const visiveis = ordenarAlunas(alunas.filter((a) => {
    if (filtroTurma && a.turmaId !== filtroTurma) return false;
    if (filtroModalidade) {
      const turmaDaAluna = turmas.find((t) => t.id === a.turmaId);
      if ((turmaDaAluna?.modalidade || "PVB") !== filtroModalidade) return false;
    }
    if (busca && !a.nome.toLowerCase().includes(busca.toLowerCase())) return false;
    return true;
  }), ordem, alunas);

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <h2 className="display" style={{ fontSize: 18, margin: 0 }}>Alunas</h2>
        {!showForm && <button className="btn-primary" onClick={openNew}>+ Nova aluna</button>}
      </div>

      {showForm && (
        <div className="card" style={{ marginBottom: 20 }}>
          {vindoDeExperimental && (
            <div style={{ fontSize: 13, color: "#5A7646", background: "#FBEEF3", borderRadius: 8, padding: "8px 12px", marginBottom: 14 }}>
              Dados trazidos da aula experimental. Complete o que falta (e-mail, CPF, endereço, nascimento e plano) e salve.
            </div>
          )}
          <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label>Nome da aluna</label>
              <input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Nome completo" />
            </div>
            <div>
              <label>Nome do responsável</label>
              <input value={form.responsavel} onChange={(e) => setForm({ ...form, responsavel: e.target.value })} placeholder="Nome do responsável" />
            </div>
            <div>
              <label>Contato</label>
              <input inputMode="numeric" value={form.contato} onChange={(e) => setForm({ ...form, contato: mascaraTelefone(e.target.value) })} placeholder="(79) 99999-9999" />
            </div>
            <div>
              <label>E-mail do responsável</label>
              <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="Para envio do contrato" />
            </div>
            <div>
              <label>CPF do responsável</label>
              <input inputMode="numeric" value={form.cpfResponsavel} onChange={(e) => setForm({ ...form, cpfResponsavel: mascaraCPF(e.target.value) })} placeholder="000.000.000-00" />
            </div>
            <div style={{ gridColumn: "1 / -1" }}>
              <label>Endereço do responsável</label>
              <input value={form.endereco} onChange={(e) => setForm({ ...form, endereco: e.target.value })} placeholder="Endereço completo (para o contrato)" />
            </div>
            <div>
              <label>Data de nascimento</label>
              <input type="date" value={form.dataNascimento} onChange={(e) => setForm({ ...form, dataNascimento: e.target.value })} />
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
              <div>
                <label>Tamanho do collant</label>
                <input value={form.tamanhoCollant} onChange={(e) => setForm({ ...form, tamanhoCollant: e.target.value.toUpperCase() })} placeholder="Ex.: 6, 8, P, M" />
              </div>
              <div>
                <label>Tamanho da sapatilha</label>
                <input value={form.tamanhoSapatilha} onChange={(e) => setForm({ ...form, tamanhoSapatilha: e.target.value })} placeholder="Ex.: 28" />
              </div>
            </div>
            <div style={{ gridColumn: "1 / -1" }}>
              <label>Turma</label>
              <select value={form.turmaId} onChange={(e) => selecionarTurma(e.target.value)}>
                <option value="">Sem turma definida</option>
                {turmas.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{t.modalidade || "PVB"}] {t.nome} · {(t.horarios || []).map((h) => h.dia).join(" e ")}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label>Plano de pagamento</label>
              <select value={form.plano} onChange={(e) => setForm({ ...form, plano: e.target.value })}>
                {PLANOS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </div>
          </div>

          {form.turmaId && turmaSelecionadaHorarios(turmas, form.turmaId).length > 1 && (
            <div style={{ marginTop: 14 }}>
              <label>Dias que ela frequenta regularmente</label>
              <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
                {turmaSelecionadaHorarios(turmas, form.turmaId).map((h) => (
                  <label key={h.dia} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13.5, color: "#53585F", fontWeight: 400 }}>
                    <input
                      type="checkbox"
                      style={{ width: "auto" }}
                      checked={(form.diasFrequenta || []).includes(h.dia)}
                      onChange={() => toggleDia(h.dia)}
                    />
                    {h.dia}{h.horario ? ` (${h.horario})` : ""}
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 14 }}>
            <div>
              <label>Desconto na mensalidade (%)</label>
              <input
                type="number" min="0" max="100"
                value={form.desconto}
                onChange={(e) => setForm({ ...form, desconto: e.target.value })}
                placeholder="Ex.: 10"
              />
            </div>
            <div>
              <label>Motivo do desconto</label>
              <input
                value={form.descontoMotivo}
                onChange={(e) => setForm({ ...form, descontoMotivo: e.target.value })}
                placeholder="Ex.: indicação da Maria"
                disabled={!form.desconto}
              />
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button className="btn-primary" onClick={save}>{editId ? "Salvar alterações" : "Adicionar aluna"}</button>
            <button className="btn-ghost" onClick={fecharForm}>Cancelar</button>
          </div>
        </div>
      )}

      {alunas.length > 0 && (
        <>
          <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
            {["", ...MODALIDADES].map((m) => (
              <button
                key={m || "todas"}
                onClick={() => setFiltroModalidade(m)}
                style={{
                  border: "none", borderRadius: 20, padding: "6px 14px", fontSize: 13, fontWeight: 600,
                  background: filtroModalidade === m ? "#53585F" : "#EFEFE4",
                  color: filtroModalidade === m ? "#fff" : "#7A7F86",
                }}
              >
                {m || "Todas"}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
            <input style={{ maxWidth: 220 }} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome..." />
            <select style={{ maxWidth: 240 }} value={filtroTurma} onChange={(e) => setFiltroTurma(e.target.value)}>
              <option value="">Todas as turmas</option>
              {turmas.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
            </select>
          </div>
          <div style={{ marginBottom: 14 }}>
            <OrdemToggle ordem={ordem} setOrdem={setOrdem} />
          </div>
        </>
      )}

      {alunas.length === 0 && !showForm ? (
        <EmptyState text="Nenhuma aluna cadastrada ainda. Comece adicionando a primeira." />
      ) : visiveis.length === 0 ? (
        <p style={{ fontSize: 13.5, color: "#A7AAAF" }}>Nenhuma aluna encontrada com esse filtro.</p>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {visiveis.map((a) => {
            const turma = turmas.find((t) => t.id === a.turmaId);
            const idade = calcIdade(a.dataNascimento);
            return (
              <div key={a.id} className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, ...(turma ? faixaModalidade(turma.modalidade) : {}) }}>
                <div style={{ flex: "1 1 260px" }}>
                  <div style={{ fontWeight: 600, fontSize: 15 }}>
                    {a.nome}{idade !== null && <span style={{ fontWeight: 400, color: "#A7AAAF" }}> · {idade} anos</span>}
                  </div>
                  <div style={{ fontSize: 13, color: "#7A7F86", marginTop: 3 }}>
                    {a.responsavel && `Resp.: ${a.responsavel}`}{a.contato && ` · ${a.contato}`}
                  </div>
                  <div style={{ fontSize: 12.5, marginTop: 4, color: turma ? "#5A7646" : "#A7AAAF" }}>
                    {turma
                      ? `[${turma.modalidade || "PVB"}] ${turma.nome}${a.diasFrequenta && a.diasFrequenta.length ? ` · ${a.diasFrequenta.join(" e ")}` : ""}`
                      : "Sem turma definida"}
                    {` · Plano ${planoInfo(a.plano).label.toLowerCase()}`}
                    {a.desconto ? ` · ${a.desconto}% de desconto${a.descontoMotivo ? ` (${a.descontoMotivo})` : ""}` : ""}
                  </div>
                  {(a.tamanhoCollant || a.tamanhoSapatilha) && (
                    <div style={{ fontSize: 12.5, marginTop: 3, color: "#7A7F86" }}>
                      {[a.tamanhoCollant && `Collant ${a.tamanhoCollant}`, a.tamanhoSapatilha && `Sapatilha ${a.tamanhoSapatilha}`].filter(Boolean).join(" · ")}
                    </div>
                  )}
                </div>
                <div style={{ display: "flex", gap: 4 }}>
                  <button className="btn-text" style={{ color: "#7A7F86" }} onClick={() => handleGerarContrato(a, turma)}>Gerar contrato</button>
                  <button className="btn-text" style={{ color: "#7A7F86" }} onClick={() => openEdit(a)}>Editar</button>
                  <button className="btn-text" style={{ color: "#A24E6E" }} onClick={() => remove(a.id)}>Remover</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function hojeISO() {
  return isoLocal(new Date());
}

function formatarData(iso) {
  const [ano, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${ano}`;
}

function PresencasView({ turmas, alunas, presencas, setPresencas, experimentais = [] }) {
  const [modo, setModo] = useState("chamada"); // "chamada" | "historico"
  const [turmaId, setTurmaId] = useState("");
  const [dia, setDia] = useState("");
  const [data, setData] = useState(hojeISO());
  const [registros, setRegistros] = useState(null); // null = nada carregado ainda
  const [showAddReposicao, setShowAddReposicao] = useState(false);
  const [repAlunaId, setRepAlunaId] = useState("");
  const [repObs, setRepObs] = useState("");
  const [showAddExperimental, setShowAddExperimental] = useState(false);
  const [expNome, setExpNome] = useState("");
  const [expContato, setExpContato] = useState("");

  const turma = turmas.find((t) => t.id === turmaId);
  const horariosDaTurma = turma ? (turma.horarios || []) : [];
  const sessionId = turmaId && dia && data ? `${turmaId}_${dia}_${data}` : null;

  // aulas experimentais agendadas (aba Experimentais) para esta turma/dia/data
  function experimentaisDaSessao(jaNaLista) {
    return experimentais
      .filter((e) => e.turmaId === turmaId && e.data === data && e.dia === dia && !e.cancelada)
      .filter((e) => !jaNaLista.some((r) => r.experimentalId === e.id))
      .map((e) => ({
        alunaId: null,
        tipo: "experimental",
        status: "presente",
        nomeExperimental: e.nomeAluna,
        experimentalId: e.id,
        obs: [e.responsavel && `Resp.: ${e.responsavel}`, e.contato].filter(Boolean).join(" · "),
      }));
  }

  function carregarSessao() {
    if (!turmaId || !dia || !data) return;
    const existente = presencas.find((p) => p.id === sessionId);
    if (existente) {
      setRegistros([...existente.registros, ...experimentaisDaSessao(existente.registros)]);
    } else {
      const regulares = alunas
        .filter((a) => a.turmaId === turmaId && (a.diasFrequenta || []).includes(dia))
        .map((a) => ({ alunaId: a.id, tipo: "regular", status: "presente", obs: "" }));
      setRegistros([...regulares, ...experimentaisDaSessao([])]);
    }
  }

  function toggleStatus(alunaId, nomeExperimental) {
    setRegistros(registros.map((r) => {
      const mesmo = nomeExperimental ? (r.tipo === "experimental" && r.nomeExperimental === nomeExperimental) : r.alunaId === alunaId;
      return mesmo ? { ...r, status: r.status === "presente" ? "falta" : "presente" } : r;
    }));
  }

  function removerRegistro(alunaId, nomeExperimental) {
    setRegistros(registros.filter((r) => {
      const mesmo = nomeExperimental ? (r.tipo === "experimental" && r.nomeExperimental === nomeExperimental) : r.alunaId === alunaId;
      return !mesmo;
    }));
  }

  function confirmarReposicao() {
    if (!repAlunaId) return;
    setRegistros([...registros, { alunaId: repAlunaId, tipo: "reposicao", status: "presente", obs: repObs }]);
    setRepAlunaId("");
    setRepObs("");
    setShowAddReposicao(false);
  }

  function confirmarExperimental() {
    if (!expNome.trim()) return;
    setRegistros([...registros, {
      alunaId: null,
      tipo: "experimental",
      status: "presente",
      obs: expContato ? `Contato: ${expContato}` : "",
      nomeExperimental: expNome,
    }]);
    setExpNome("");
    setExpContato("");
    setShowAddExperimental(false);
  }

  function salvarChamada() {
    const sessao = { id: sessionId, turmaId, dia, data, registros };
    const outras = presencas.filter((p) => p.id !== sessionId);
    setPresencas([...outras, sessao]);
  }

  const jaCarregado = registros !== null;
  const alunasDisponveisReposicao = alunas.filter((a) => !(registros || []).some((r) => r.alunaId === a.id));

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <h2 className="display" style={{ fontSize: 18, margin: 0 }}>Presenças</h2>
        <div style={{ display: "flex", gap: 6 }}>
          <button
            className="btn-ghost"
            style={modo === "chamada" ? { borderColor: "#5A7646", color: "#5A7646" } : {}}
            onClick={() => setModo("chamada")}
          >
            Fazer chamada
          </button>
          <button
            className="btn-ghost"
            style={modo === "historico" ? { borderColor: "#5A7646", color: "#5A7646" } : {}}
            onClick={() => setModo("historico")}
          >
            Histórico
          </button>
        </div>
      </div>

      {modo === "historico" ? (
        <Historico turmas={turmas} alunas={alunas} presencas={presencas} onAbrir={(p) => {
          setTurmaId(p.turmaId);
          setDia(p.dia);
          setData(p.data);
          setRegistros(p.registros);
          setModo("chamada");
        }} />
      ) : turmas.length === 0 ? (
        <EmptyState text="Cadastre pelo menos uma turma antes de fazer a chamada." />
      ) : (
        <div>
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="grid-4" style={{ display: "grid", gridTemplateColumns: "1.3fr 1fr 1fr", gap: 12 }}>
              <div>
                <label>Turma</label>
                <select value={turmaId} onChange={(e) => { setTurmaId(e.target.value); setDia(""); setRegistros(null); }}>
                  <option value="">Selecione a turma</option>
                  {turmas.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                </select>
              </div>
              <div>
                <label>Dia</label>
                <select value={dia} onChange={(e) => { setDia(e.target.value); setRegistros(null); }} disabled={!turmaId}>
                  <option value="">Selecione</option>
                  {horariosDaTurma.map((h) => <option key={h.dia} value={h.dia}>{h.dia}{h.horario ? ` · ${h.horario}` : ""}</option>)}
                </select>
              </div>
              <div>
                <label>Data</label>
                <input type="date" value={data} onChange={(e) => { setData(e.target.value); setRegistros(null); }} />
              </div>
            </div>
            <div style={{ marginTop: 14 }}>
              <button className="btn-primary" disabled={!turmaId || !dia || !data} onClick={carregarSessao}>
                Abrir chamada
              </button>
            </div>
          </div>

          {jaCarregado && (
            <div>
              <div style={{ fontSize: 13, color: "#A7AAAF", marginBottom: 10 }}>
                {turma?.nome} · {dia} · {formatarData(data)}
              </div>

              {registros.length === 0 ? (
                <EmptyState text="Nenhuma aluna regular nesse dia. Adicione uma reposição se necessário." />
              ) : (
                <div style={{ display: "grid", gap: 8 }}>
                  {registros.map((r) => {
                    const a = r.tipo === "experimental" ? null : alunas.find((al) => al.id === r.alunaId);
                    const nomeExibido = r.tipo === "experimental" ? r.nomeExperimental : a?.nome;
                    if (!nomeExibido) return null;
                    const presente = r.status === "presente";
                    return (
                      <div key={r.alunaId || `exp-${r.nomeExperimental}-${registros.indexOf(r)}`} className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px" }}>
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 14.5 }}>
                            {nomeExibido}
                            {r.tipo === "reposicao" && (
                              <span style={{ marginLeft: 8, fontSize: 11.5, fontWeight: 600, color: "#B8913A", border: "1px solid #B8913A", borderRadius: 10, padding: "1px 8px" }}>
                                REPOSIÇÃO
                              </span>
                            )}
                            {r.tipo === "experimental" && (
                              <span style={{ marginLeft: 8, fontSize: 11.5, fontWeight: 600, color: "#5A7646", border: "1px solid #5A7646", borderRadius: 10, padding: "1px 8px" }}>
                                EXPERIMENTAL
                              </span>
                            )}
                          </div>
                          {r.obs && <div style={{ fontSize: 12.5, color: "#A7AAAF", marginTop: 2 }}>{r.obs}</div>}
                        </div>
                        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                          <button
                            onClick={() => toggleStatus(r.alunaId, r.tipo === "experimental" ? r.nomeExperimental : null)}
                            style={{
                              border: "none", borderRadius: 20, padding: "6px 14px", fontSize: 13, fontWeight: 600,
                              background: presente ? "#EDF2E8" : "#FBEEF3",
                              color: presente ? "#5A7646" : "#A24E6E",
                            }}
                          >
                            {presente ? "Presente" : "Faltou"}
                          </button>
                          {(r.tipo === "reposicao" || r.tipo === "experimental") && (
                            <button className="btn-text" style={{ color: "#A7AAAF" }} onClick={() => removerRegistro(r.alunaId, r.tipo === "experimental" ? r.nomeExperimental : null)}>Remover</button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {showAddReposicao ? (
                <div className="card" style={{ marginTop: 14 }}>
                  <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <div>
                      <label>Aluna (reposição)</label>
                      <select value={repAlunaId} onChange={(e) => setRepAlunaId(e.target.value)}>
                        <option value="">Selecione a aluna</option>
                        {alunasDisponveisReposicao.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
                      </select>
                    </div>
                    <div>
                      <label>Observação (opcional)</label>
                      <input value={repObs} onChange={(e) => setRepObs(e.target.value)} placeholder="Ex.: repondo falta de 12/08" />
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
                    <button className="btn-primary" onClick={confirmarReposicao}>Adicionar à chamada</button>
                    <button className="btn-ghost" onClick={() => setShowAddReposicao(false)}>Cancelar</button>
                  </div>
                </div>
              ) : showAddExperimental ? (
                <div className="card" style={{ marginTop: 14 }}>
                  <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                    <div>
                      <label>Nome da aluna (experimental)</label>
                      <input value={expNome} onChange={(e) => setExpNome(e.target.value)} placeholder="Nome completo" />
                    </div>
                    <div>
                      <label>Contato do responsável (opcional)</label>
                      <input inputMode="numeric" value={expContato} onChange={(e) => setExpContato(mascaraTelefone(e.target.value))} placeholder="(79) 99999-9999" />
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
                    <button className="btn-primary" onClick={confirmarExperimental}>Adicionar à chamada</button>
                    <button className="btn-ghost" onClick={() => setShowAddExperimental(false)}>Cancelar</button>
                  </div>
                </div>
              ) : (
                <div style={{ display: "flex", gap: 8, marginTop: 14, flexWrap: "wrap" }}>
                  <button className="btn-ghost" onClick={() => setShowAddReposicao(true)}>
                    + Adicionar aluna em reposição
                  </button>
                  <button className="btn-ghost" onClick={() => setShowAddExperimental(true)}>
                    + Adicionar aula experimental
                  </button>
                </div>
              )}

              <div style={{ marginTop: 20 }}>
                <button className="btn-primary" onClick={salvarChamada}>Salvar chamada</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ExperimentaisView({ turmas, alunas, presencas, experimentais, setExperimentais, onCadastrarAluna }) {
  const vazio = { turmaId: "", data: "", nomeAluna: "", responsavel: "", contato: "" };
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(vazio);
  const [erro, setErro] = useState("");
  const [mostrarAnteriores, setMostrarAnteriores] = useState(false);

  const turmaForm = turmas.find((t) => t.id === form.turmaId);
  const diasTurmaForm = turmaForm ? (turmaForm.horarios || []).map((h) => h.dia) : [];
  const hoje = hojeISO();

  function abrirNova() {
    setForm(vazio);
    setEditId(null);
    setErro("");
    setShowForm(true);
  }

  function abrirEdicao(e) {
    setForm({ turmaId: e.turmaId, data: e.data, nomeAluna: e.nomeAluna, responsavel: e.responsavel || "", contato: e.contato || "" });
    setEditId(e.id);
    setErro("");
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function salvar() {
    if (!form.turmaId) return setErro("Escolha a turma.");
    if (!form.data) return setErro("Escolha a data da aula.");
    if (!form.nomeAluna.trim()) return setErro("Informe o nome da aluna.");
    const dia = diaDaSemana(form.data);
    if (!diasTurmaForm.includes(dia)) {
      return setErro(`A turma ${turmaForm.nome} não tem aula na ${dia.toLowerCase()}. Dias da turma: ${diasTurmaForm.join(", ")}.`);
    }
    const dados = { ...form, nomeAluna: form.nomeAluna.trim(), dia };
    if (editId) {
      setExperimentais(experimentais.map((e) => (e.id === editId ? { ...e, ...dados } : e)));
    } else {
      setExperimentais([...experimentais, { id: uid(), ...dados, criadaEm: hoje }]);
    }
    setShowForm(false);
  }

  function remover(id) {
    if (!window.confirm("Remover esta aula experimental?")) return;
    setExperimentais(experimentais.filter((e) => e.id !== id));
  }

  // o que aconteceu na chamada daquele dia
  function situacao(e) {
    if (e.alunaId) return { txt: "Matriculada", cor: "#5A7646", bg: "#EDF2E8" };
    const sessao = presencas.find((p) => p.id === `${e.turmaId}_${e.dia}_${e.data}`);
    const reg = sessao?.registros.find((r) => r.experimentalId === e.id);
    if (reg) {
      return reg.status === "presente"
        ? { txt: "Compareceu", cor: "#5A7646", bg: "#EDF2E8" }
        : { txt: "Faltou", cor: "#A24E6E", bg: "#FBEEF3" };
    }
    if (e.data === hoje) return { txt: "Hoje", cor: "#87661E", bg: "#FBF4E3" };
    if (e.data > hoje) return { txt: "Agendada", cor: "#5A7646", bg: "#FBEEF3" };
    return { txt: "Sem chamada", cor: "#A7AAAF", bg: "#EFEFE4" };
  }

  const ordenar = (a, b) => (a.data + (a.nomeAluna || "")).localeCompare(b.data + (b.nomeAluna || ""));
  const proximas = experimentais.filter((e) => e.data >= hoje).sort(ordenar);
  const anteriores = experimentais.filter((e) => e.data < hoje).sort(ordenar).reverse();

  function Cartao({ e }) {
    const turma = turmas.find((t) => t.id === e.turmaId);
    const horario = (turma?.horarios || []).find((h) => h.dia === e.dia)?.horario;
    const sit = situacao(e);
    const wa = linkWhatsApp(e.contato);
    const alunaCadastrada = e.alunaId && alunas.find((a) => a.id === e.alunaId);
    return (
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: 15 }}>
            {e.nomeAluna}
            <span style={{ marginLeft: 8, fontSize: 11.5, fontWeight: 600, color: sit.cor, background: sit.bg, borderRadius: 10, padding: "2px 9px" }}>
              {sit.txt}
            </span>
          </div>
          <div style={{ fontSize: 13, color: "#7A7F86", marginTop: 3 }}>
            {e.responsavel && `Resp.: ${e.responsavel}`}
            {e.contato && (
              <>
                {e.responsavel ? " · " : ""}
                {wa ? <a href={wa} target="_blank" rel="noreferrer" style={{ color: "#7A7F86" }}>{e.contato}</a> : e.contato}
              </>
            )}
          </div>
          <div style={{ fontSize: 12.5, marginTop: 4, color: turma ? "#5A7646" : "#A7AAAF" }}>
            {e.dia}, {formatarData(e.data)}{horario ? ` · ${horario}` : ""} · {turma ? `[${turma.modalidade || "PVB"}] ${turma.nome}` : "Turma removida"}
          </div>
        </div>
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
          {!alunaCadastrada && (
            <button className="btn-text" style={{ color: "#5A7646", fontWeight: 600 }} onClick={() => onCadastrarAluna(e)}>
              Cadastrar como aluna
            </button>
          )}
          <button className="btn-text" style={{ color: "#7A7F86" }} onClick={() => abrirEdicao(e)}>Editar</button>
          <button className="btn-text" style={{ color: "#A24E6E" }} onClick={() => remover(e.id)}>Remover</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <h2 className="display" style={{ fontSize: 18, margin: 0 }}>Aulas experimentais</h2>
        {!showForm && <button className="btn-primary" onClick={abrirNova}>+ Nova aula experimental</button>}
      </div>

      {showForm && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div style={{ gridColumn: "1 / -1" }}>
              <label>Turma</label>
              <select value={form.turmaId} onChange={(ev) => { setForm({ ...form, turmaId: ev.target.value, data: "" }); setErro(""); }}>
                <option value="">Selecione a turma</option>
                {turmas.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{t.modalidade || "PVB"}] {t.nome} · {(t.horarios || []).map((h) => h.dia + (h.horario ? ` ${h.horario}` : "")).join(" e ")}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ gridColumn: "1 / -1" }}>
              <label>Data da aula</label>
              {turmaForm && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  {proximasDatasDaTurma(turmaForm).map((iso) => (
                    <button
                      key={iso}
                      type="button"
                      onClick={() => { setForm({ ...form, data: iso }); setErro(""); }}
                      style={{
                        border: "none", borderRadius: 20, padding: "6px 12px", fontSize: 12.5, fontWeight: 600,
                        background: form.data === iso ? "#53585F" : "#EFEFE4",
                        color: form.data === iso ? "#fff" : "#7A7F86",
                      }}
                    >
                      {diaDaSemana(iso).slice(0, 3)} {formatarData(iso).slice(0, 5)}
                    </button>
                  ))}
                </div>
              )}
              <input
                type="date"
                style={{ maxWidth: 220 }}
                value={form.data}
                disabled={!form.turmaId}
                onChange={(ev) => { setForm({ ...form, data: ev.target.value }); setErro(""); }}
              />
            </div>
            <div>
              <label>Nome da aluna</label>
              <input value={form.nomeAluna} onChange={(ev) => setForm({ ...form, nomeAluna: ev.target.value })} placeholder="Nome completo" />
            </div>
            <div>
              <label>Nome do responsável</label>
              <input value={form.responsavel} onChange={(ev) => setForm({ ...form, responsavel: ev.target.value })} placeholder="Nome do responsável" />
            </div>
            <div>
              <label>Telefone do responsável</label>
              <input inputMode="numeric" value={form.contato} onChange={(ev) => setForm({ ...form, contato: mascaraTelefone(ev.target.value) })} placeholder="(79) 99999-9999" />
            </div>
          </div>
          {erro && <div style={{ fontSize: 13, color: "#A24E6E", marginTop: 12 }}>{erro}</div>}
          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button className="btn-primary" onClick={salvar}>{editId ? "Salvar alterações" : "Agendar aula experimental"}</button>
            <button className="btn-ghost" onClick={() => setShowForm(false)}>Cancelar</button>
          </div>
        </div>
      )}

      <div style={{ fontSize: 13, fontWeight: 600, color: "#7A7F86", margin: "4px 0 10px" }}>
        Próximas aulas ({proximas.length})
      </div>
      {proximas.length === 0 ? (
        <EmptyState text="Nenhuma aula experimental agendada." />
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {proximas.map((e) => <Cartao key={e.id} e={e} />)}
        </div>
      )}

      {anteriores.length > 0 && (
        <div style={{ marginTop: 24 }}>
          <button className="btn-ghost" onClick={() => setMostrarAnteriores(!mostrarAnteriores)}>
            {mostrarAnteriores ? "Ocultar" : "Ver"} aulas anteriores ({anteriores.length})
          </button>
          {mostrarAnteriores && (
            <div style={{ display: "grid", gap: 10, marginTop: 12 }}>
              {anteriores.map((e) => <Cartao key={e.id} e={e} />)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Historico({ turmas, alunas, presencas, onAbrir }) {
  const ordenadas = [...presencas].sort((a, b) => (a.data < b.data ? 1 : -1));

  if (ordenadas.length === 0) {
    return <EmptyState text="Nenhuma chamada registrada ainda." />;
  }

  return (
    <div style={{ display: "grid", gap: 10 }}>
      {ordenadas.map((p) => {
        const turma = turmas.find((t) => t.id === p.turmaId);
        const presentes = p.registros.filter((r) => r.status === "presente").length;
        const faltas = p.registros.filter((r) => r.status === "falta").length;
        const reposicoes = p.registros.filter((r) => r.tipo === "reposicao").length;
        const experimentais = p.registros.filter((r) => r.tipo === "experimental").length;
        return (
          <div key={p.id} className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontWeight: 600, fontSize: 14.5 }}>
                {turma ? turma.nome : "Turma removida"} · {p.dia} · {formatarData(p.data)}
              </div>
              <div style={{ fontSize: 12.5, color: "#A7AAAF", marginTop: 3 }}>
                {presentes} presente{presentes !== 1 ? "s" : ""} · {faltas} falta{faltas !== 1 ? "s" : ""}
                {reposicoes > 0 && ` · ${reposicoes} reposição${reposicoes !== 1 ? "ões" : ""}`}
                {experimentais > 0 && ` · ${experimentais} experimental${experimentais !== 1 ? "is" : ""}`}
              </div>
            </div>
            <button className="btn-text" style={{ color: "#5A7646" }} onClick={() => onAbrir(p)}>Abrir</button>
          </div>
        );
      })}
    </div>
  );
}

const NOMES_MES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

function mesAtualISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function diasNoMes(ano, mesIndex) {
  return new Date(ano, mesIndex + 1, 0).getDate();
}

function PagamentosView({ alunas, turmas, pagamentos, setPagamentos, config, setConfig }) {
  const [mesSelecionado, setMesSelecionado] = useState(mesAtualISO());
  const [showConfig, setShowConfig] = useState(false);
  const [configForm, setConfigForm] = useState(config);
  const [modalidadeConfigAtiva, setModalidadeConfigAtiva] = useState(MODALIDADES[0]);
  const [planoConfigAtivo, setPlanoConfigAtivo] = useState("mensal");
  const [filtroModalidade, setFiltroModalidade] = useState("");
  const [ordem, setOrdem] = useState("alfabetica");
  const [editandoValorId, setEditandoValorId] = useState(null);
  const [valorEditForm, setValorEditForm] = useState("");

  useEffect(() => {
    setConfigForm(config);
  }, [config]);

  const [ano, mesStr] = mesSelecionado.split("-");
  const anoNum = Number(ano);
  const mesIndex = Number(mesStr) - 1;

  // combinações modalidade+plano+dias em uso, pra saber quais valores configurar
  const combosEmUso = Array.from(new Set(
    alunas.filter((a) => a.turmaId && (a.diasFrequenta || []).length > 0)
      .map((a) => {
        const turma = turmas.find((t) => t.id === a.turmaId);
        const modalidade = turma?.modalidade || "PVB";
        return `${modalidade}|${a.plano || "mensal"}|${a.diasFrequenta.length}`;
      })
  )).sort();

  const doMesSemOrdem = pagamentos.filter((p) => {
    if (p.mes !== mesSelecionado) return false;
    if (filtroModalidade) {
      const a = alunas.find((al) => al.id === p.alunaId);
      const t = a && turmas.find((tu) => tu.id === a.turmaId);
      if ((t?.modalidade || "PVB") !== filtroModalidade) return false;
    }
    return true;
  });
  // ordena os pagamentos pela aluna (A-Z ou última matriculada); pagamentos de aluna removida vão pro fim
  const posAluna = new Map(ordenarAlunas(alunas, ordem, alunas).map((a, i) => [a.id, i]));
  const doMes = [...doMesSemOrdem].sort((x, y) => (posAluna.get(x.alunaId) ?? Infinity) - (posAluna.get(y.alunaId) ?? Infinity));

  function salvarConfig() {
    setConfig(configForm);
    setShowConfig(false);
  }

  // pra alunas de plano trimestral/semestral: verifica se já existe cobrança
  // recente o bastante pra cobrir o mês selecionado, olhando o último pagamento gerado
  function precisaGerarNesteMes(aluna) {
    const plano = aluna.plano || "mensal";
    const periodo = planoInfo(plano).meses;
    const doAluna = pagamentos.filter((p) => p.alunaId === aluna.id).sort((x, y) => (x.mes < y.mes ? 1 : -1));
    if (doAluna.length === 0) return true; // primeira cobrança
    const ultimo = doAluna[0];
    if (ultimo.mes === mesSelecionado) return false; // já gerado neste mês
    return diffMeses(ultimo.mes, mesSelecionado) >= periodo;
  }

  function gerarMensalidades() {
    const diaVenc = Math.min(config.diaVencimento || 10, diasNoMes(anoNum, mesIndex));
    const vencimento = `${ano}-${mesStr}-${String(diaVenc).padStart(2, "0")}`;
    const jaGeradasNesteMes = new Set(pagamentos.filter((p) => p.mes === mesSelecionado).map((p) => p.alunaId));
    const novas = [];
    alunas.forEach((a) => {
      if (!a.turmaId || !(a.diasFrequenta || []).length) return;
      if (jaGeradasNesteMes.has(a.id)) return;
      if (!precisaGerarNesteMes(a)) return;
      const plano = a.plano || "mensal";
      const qtd = a.diasFrequenta.length;
      const turma = turmas.find((t) => t.id === a.turmaId);
      const modalidade = turma?.modalidade || "PVB";
      const valorBase = config.valoresPorModalidade?.[modalidade]?.[plano]?.[qtd];
      const desconto = Number(a.desconto) || 0;
      const valor = valorBase ? Math.round(valorBase * (1 - desconto / 100) * 100) / 100 : valorBase;
      novas.push({
        id: uid(),
        alunaId: a.id,
        mes: mesSelecionado,
        valor: valor || 0,
        valorBase: valorBase || 0,
        desconto,
        vencimento,
        status: "pendente",
        plano,
        modalidade,
        periodoMeses: planoInfo(plano).meses,
      });
    });
    if (novas.length > 0) setPagamentos([...pagamentos, ...novas]);
  }

  function alternarStatus(id) {
    setPagamentos(pagamentos.map((p) => (p.id === id ? { ...p, status: p.status === "pago" ? "pendente" : "pago" } : p)));
  }

  function abrirEdicaoValor(p) {
    setEditandoValorId(p.id);
    setValorEditForm(String(p.valor ?? ""));
  }

  function salvarValorEditado(id) {
    const novoValor = Number(valorEditForm);
    if (Number.isNaN(novoValor) || novoValor < 0) return;
    setPagamentos(pagamentos.map((p) => (p.id === id ? { ...p, valor: novoValor, ajustadoManualmente: true } : p)));
    setEditandoValorId(null);
  }

  const combosSemValorConfigurado = combosEmUso.filter((c) => {
    const [modalidade, plano, qtd] = c.split("|");
    return !config.valoresPorModalidade?.[modalidade]?.[plano]?.[qtd];
  });
  const hoje = hojeISO();

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <h2 className="display" style={{ fontSize: 18, margin: 0 }}>Pagamentos</h2>
        <button className="btn-ghost" onClick={() => setShowConfig(!showConfig)}>
          {showConfig ? "Fechar configurações" : "Configurar valores"}
        </button>
      </div>

      {showConfig && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div style={{ marginBottom: 14 }}>
            <label>Dia de vencimento (todo mês)</label>
            <input
              type="number" min="1" max="28" style={{ maxWidth: 100 }}
              value={configForm.diaVencimento}
              onChange={(e) => setConfigForm({ ...configForm, diaVencimento: Number(e.target.value) })}
            />
          </div>

          <div style={{ marginBottom: 4, fontSize: 13, color: "#7A7F86", fontWeight: 600 }}>Escola / modalidade</div>
          <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>
            {MODALIDADES.map((m) => (
              <button
                key={m}
                onClick={() => setModalidadeConfigAtiva(m)}
                style={{
                  border: "none", borderRadius: 20, padding: "6px 14px", fontSize: 13, fontWeight: 600,
                  background: modalidadeConfigAtiva === m ? "#5A7646" : "#EFEFE4",
                  color: modalidadeConfigAtiva === m ? "#fff" : "#7A7F86",
                }}
              >
                {m}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", gap: 6, marginBottom: 12 }}>
            {PLANOS.map((p) => (
              <button
                key={p.id}
                onClick={() => setPlanoConfigAtivo(p.id)}
                style={{
                  border: "none", borderRadius: 20, padding: "6px 14px", fontSize: 13, fontWeight: 600,
                  background: planoConfigAtivo === p.id ? "#53585F" : "#EFEFE4",
                  color: planoConfigAtivo === p.id ? "#fff" : "#7A7F86",
                }}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div>
            <label>
              {modalidadeConfigAtiva} · valor do plano {planoInfo(planoConfigAtivo).label.toLowerCase()} por quantidade de dias frequentados
              {planoConfigAtivo !== "mensal" && " (valor total do período, não por mês)"}
            </label>
            <div style={{ display: "grid", gap: 8 }}>
              {[1, 2, 3, 4].map((n) => (
                <div key={n} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ fontSize: 13.5, width: 90 }}>{n} dia{n > 1 ? "s" : ""}/semana</span>
                  <input
                    type="number" min="0" step="0.01" style={{ maxWidth: 140 }}
                    value={configForm.valoresPorModalidade?.[modalidadeConfigAtiva]?.[planoConfigAtivo]?.[n] ?? ""}
                    onChange={(e) => setConfigForm({
                      ...configForm,
                      valoresPorModalidade: {
                        ...configForm.valoresPorModalidade,
                        [modalidadeConfigAtiva]: {
                          ...configForm.valoresPorModalidade?.[modalidadeConfigAtiva],
                          [planoConfigAtivo]: {
                            ...configForm.valoresPorModalidade?.[modalidadeConfigAtiva]?.[planoConfigAtivo],
                            [n]: Number(e.target.value),
                          },
                        },
                      },
                    })}
                    placeholder="R$"
                  />
                </div>
              ))}
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button className="btn-primary" onClick={salvarConfig}>Salvar configurações</button>
            <button className="btn-ghost" onClick={() => { setConfigForm(config); setShowConfig(false); }}>Cancelar</button>
          </div>
        </div>
      )}

      {!showConfig && combosSemValorConfigurado.length > 0 && (
        <div style={{ background: "#FBF4E3", color: "#87661E", padding: "10px 14px", borderRadius: 8, fontSize: 13, marginBottom: 16 }}>
          Falta configurar o valor de: {combosSemValorConfigurado.map((c) => {
            const [modalidade, plano, qtd] = c.split("|");
            return `${modalidade} · ${planoInfo(plano).label} · ${qtd} dia(s)/semana`;
          }).join(", ")} — clique em "Configurar valores".
        </div>
      )}

      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
        <input type="month" value={mesSelecionado} onChange={(e) => setMesSelecionado(e.target.value)} style={{ maxWidth: 170 }} />
        <button className="btn-primary" onClick={gerarMensalidades}>Gerar mensalidades do mês</button>
      </div>

      <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
        {["", ...MODALIDADES].map((m) => (
          <button
            key={m || "todas"}
            onClick={() => setFiltroModalidade(m)}
            style={{
              border: "none", borderRadius: 20, padding: "6px 14px", fontSize: 13, fontWeight: 600,
              background: filtroModalidade === m ? "#53585F" : "#EFEFE4",
              color: filtroModalidade === m ? "#fff" : "#7A7F86",
            }}
          >
            {m || "Todas"}
          </button>
        ))}
      </div>

      {doMes.length > 0 && (
        <div style={{ marginBottom: 14 }}>
          <OrdemToggle ordem={ordem} setOrdem={setOrdem} />
        </div>
      )}

      {doMes.length === 0 ? (
        <EmptyState text={`Nenhuma mensalidade gerada para ${NOMES_MES[mesIndex]}/${ano} ainda.`} />
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {doMes.map((p) => {
            const a = alunas.find((al) => al.id === p.alunaId);
            const atrasado = p.status !== "pago" && p.vencimento < hoje;
            const editando = editandoValorId === p.id;
            const infoPlano = planoInfo(p.plano || "mensal");
            return (
              <div key={p.id} className="card" style={{ padding: "12px 16px", ...faixaModalidade(p.modalidade || turmas.find((t) => t.id === a?.turmaId)?.modalidade) }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14.5 }}>
                      {a ? a.nome : "Aluna removida"}
                      {infoPlano.id !== "mensal" && (
                        <span style={{ fontWeight: 600, fontSize: 11, marginLeft: 8, background: "#EFEFE4", color: "#5A7646", borderRadius: 20, padding: "2px 9px" }}>
                          {infoPlano.label}
                        </span>
                      )}
                    </div>
                    {!editando ? (
                      <div style={{ fontSize: 12.5, color: "#A7AAAF", marginTop: 2 }}>
                        Vencimento {formatarData(p.vencimento)} · R$ {Number(p.valor).toFixed(2)}
                        {p.ajustadoManualmente
                          ? " (valor ajustado manualmente)"
                          : p.desconto > 0 && ` (${p.desconto}% de desconto sobre R$ ${Number(p.valorBase).toFixed(2)})`}
                        {!p.valor && " · valor não configurado"}
                      </div>
                    ) : (
                      <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
                        <input
                          type="number" min="0" step="0.01" style={{ maxWidth: 130 }}
                          value={valorEditForm}
                          onChange={(e) => setValorEditForm(e.target.value)}
                          placeholder="Novo valor"
                        />
                        <button className="btn-text" style={{ color: "#5A7646" }} onClick={() => salvarValorEditado(p.id)}>Salvar</button>
                        <button className="btn-text" style={{ color: "#A7AAAF" }} onClick={() => setEditandoValorId(null)}>Cancelar</button>
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    {!editando && (
                      <button className="btn-text" style={{ color: "#7A7F86" }} onClick={() => abrirEdicaoValor(p)}>Editar valor</button>
                    )}
                    <button
                      onClick={() => alternarStatus(p.id)}
                      style={{
                        border: "none", borderRadius: 20, padding: "6px 14px", fontSize: 13, fontWeight: 600,
                        background: p.status === "pago" ? "#EDF2E8" : atrasado ? "#FBEEF3" : "#EFEFE4",
                        color: p.status === "pago" ? "#5A7646" : atrasado ? "#A24E6E" : "#7A7F86",
                      }}
                    >
                      {p.status === "pago" ? "Pago" : atrasado ? "Atrasado" : "Pendente"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const STATUS_CONTRATO = [
  { id: "pendente", label: "Pendente de assinatura", bg: "#FBF4E3", fg: "#87661E" },
  { id: "ativo", label: "Ativo", bg: "#EDF2E8", fg: "#5A7646" },
  { id: "encerrado", label: "Encerrado", bg: "#EFEFE4", fg: "#7A7F86" },
];

function statusInfo(id) {
  return STATUS_CONTRATO.find((s) => s.id === id) || STATUS_CONTRATO[0];
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Falha ao ler arquivo"));
    reader.readAsDataURL(file);
  });
}

function ContratosView({ alunas, turmas, contratos, setContratos }) {
  const [editId, setEditId] = useState(null); // alunaId sendo editado
  const [busca, setBusca] = useState("");
  const [statusForm, setStatusForm] = useState("pendente");
  const [dataForm, setDataForm] = useState("");
  const [arquivoInfo, setArquivoInfo] = useState(null); // {nome, tipo}
  const [uploading, setUploading] = useState(false);
  const [fileError, setFileError] = useState("");
  const [enviandoId, setEnviandoId] = useState(null);
  const [verificando, setVerificando] = useState(false);
  const [avisoAutentique, setAvisoAutentique] = useState("");

  // Envia o contrato preenchido para assinatura na Autentique
  async function enviarParaAssinatura(aluna) {
    if (!aluna.email) {
      window.alert("Cadastre o e-mail do responsável (em Alunas > Editar) antes de enviar para assinatura.");
      return;
    }
    if (!aluna.responsavel || !aluna.endereco) {
      if (!window.confirm("Faltam dados da contratante (nome e/ou endereço). Enviar mesmo assim, com esses campos em branco?")) return;
    }
    const anterior = contratoDe(aluna.id);
    const substituirId = anterior?.autentiqueId && anterior.status === "pendente" ? anterior.autentiqueId : null;
    const pergunta = substituirId && !anterior.autentiqueRecusado
      ? `Reenviar o contrato de ${aluna.nome} para ${aluna.email}?\n\nO contrato enviado antes será cancelado na Autentique (o link antigo deixa de funcionar) e um novo será gerado com os dados atuais do cadastro.`
      : `Enviar o contrato de ${aluna.nome} para assinatura de ${aluna.email}?`;
    if (!window.confirm(pergunta)) return;
    setEnviandoId(aluna.id);
    try {
      const turma = turmas.find((t) => t.id === aluna.turmaId);
      const r = await enviarContratoAutentique(aluna, turma, substituirId);
      const existente = contratoDe(aluna.id);
      const registro = {
        ...(existente || {}),
        id: existente?.id || uid(),
        alunaId: aluna.id,
        status: "pendente",
        dataAssinatura: "",
        autentiqueId: r.documentoId,
        autentiqueLink: r.linkAssinatura || "",
        autentiqueEnviadoEm: hojeISO(),
        autentiqueEmail: aluna.email,
        autentiqueRecusado: false,
        autentiqueSandbox: !!r.sandbox,
      };
      setContratos([...contratos.filter((c) => c.alunaId !== aluna.id), registro]);
      let aviso = `Contrato de ${aluna.nome} enviado para ${aluna.email}.`;
      if (substituirId && r.anteriorCancelado) aviso += " O contrato anterior foi cancelado na Autentique.";
      if (substituirId && r.anteriorCancelado === false && !anterior.autentiqueSandbox) {
        aviso += " Atenção: não consegui cancelar o contrato anterior; exclua-o manualmente no painel da Autentique.";
      }
      setAvisoAutentique(aviso);
    } catch (err) {
      window.alert("Não foi possível enviar para a Autentique: " + err.message);
    }
    setEnviandoId(null);
  }

  // Consulta na Autentique os contratos pendentes; os assinados viram "Ativo" com o PDF anexado
  async function verificarAssinaturas(silencioso = false) {
    const pendentes = contratos.filter((c) => c.autentiqueId && c.status === "pendente" && !c.autentiqueRecusado);
    if (pendentes.length === 0) {
      if (!silencioso) setAvisoAutentique("Nenhum contrato aguardando assinatura.");
      return;
    }
    setVerificando(true);
    const atualizados = {};
    let assinados = 0;
    let erros = 0;
    for (const c of pendentes) {
      try {
        const r = await consultarContratoAutentique(c.autentiqueId);
        if (r.status === "assinado") {
          const aluna = alunas.find((a) => a.id === c.alunaId);
          let arquivo = {};
          if (r.pdfBase64) {
            await storage.set(`contrato_arquivo_${c.alunaId}`, `data:application/pdf;base64,${r.pdfBase64}`);
            arquivo = { arquivoNome: `Contrato assinado - ${aluna?.nome || "aluna"}.pdf`, arquivoTipo: "application/pdf" };
          }
          atualizados[c.alunaId] = { ...c, ...arquivo, status: "ativo", dataAssinatura: r.assinadoEm || hojeISO() };
          assinados++;
        } else if (r.status === "recusado") {
          atualizados[c.alunaId] = { ...c, autentiqueRecusado: true };
        }
      } catch {
        erros++;
      }
    }
    if (Object.keys(atualizados).length) {
      setContratos(contratos.map((c) => atualizados[c.alunaId] || c));
    }
    setVerificando(false);
    if (!silencioso || assinados || erros) {
      setAvisoAutentique(
        `${assinados} contrato(s) assinado(s) atualizado(s)` +
        (erros ? ` · ${erros} não puderam ser consultados` : "") + "."
      );
    }
  }

  // Ao abrir a aba, verifica automaticamente os contratos enviados
  useEffect(() => {
    verificarAssinaturas(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function contratoDe(alunaId) {
    return contratos.find((c) => c.alunaId === alunaId);
  }

  function abrirEdicao(aluna) {
    const c = contratoDe(aluna.id);
    setStatusForm(c?.status || "pendente");
    setDataForm(c?.dataAssinatura || "");
    setArquivoInfo(c?.arquivoNome ? { nome: c.arquivoNome, tipo: c.arquivoTipo } : null);
    setFileError("");
    setEditId(aluna.id);
  }

  async function selecionarArquivo(e, alunaId) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) {
      setFileError("Arquivo muito grande (máximo ~4MB). Tente uma foto/scan mais leve.");
      return;
    }
    setUploading(true);
    setFileError("");
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await storage.set(`contrato_arquivo_${alunaId}`, dataUrl);
      if (!res) throw new Error("falha");
      setArquivoInfo({ nome: file.name, tipo: file.type });
    } catch {
      setFileError("Não foi possível salvar o arquivo. Tente novamente.");
    }
    setUploading(false);
  }

  async function removerArquivo(alunaId) {
    try {
      await storage.delete(`contrato_arquivo_${alunaId}`);
    } catch {
      // segue mesmo se não existir
    }
    setArquivoInfo(null);
  }

  async function verArquivo(alunaId) {
    try {
      const res = await storage.get(`contrato_arquivo_${alunaId}`);
      if (res?.value) {
        const w = window.open();
        if (w) w.document.write(`<iframe src="${res.value}" style="border:none;width:100%;height:100vh;"></iframe>`);
      }
    } catch {
      setFileError("Não foi possível abrir o arquivo.");
    }
  }

  function salvar(alunaId) {
    const existente = contratoDe(alunaId);
    const registro = {
      ...(existente || {}),
      id: existente?.id || uid(),
      alunaId,
      status: statusForm,
      dataAssinatura: dataForm,
      arquivoNome: arquivoInfo?.nome || "",
      arquivoTipo: arquivoInfo?.tipo || "",
    };
    const outros = contratos.filter((c) => c.alunaId !== alunaId);
    setContratos([...outros, registro]);
    setEditId(null);
  }

  const visiveis = alunas.filter((a) => !busca || a.nome.toLowerCase().includes(busca.toLowerCase()));

  return (
    <div>
      <h2 className="display" style={{ fontSize: 18, margin: "0 0 16px" }}>Contratos</h2>

      {alunas.length === 0 ? (
        <EmptyState text="Cadastre alunas primeiro para gerenciar os contratos delas." />
      ) : (
        <>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 14 }}>
            <input style={{ maxWidth: 260 }} value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome..." />
            <button className="btn-ghost" onClick={() => verificarAssinaturas(false)} disabled={verificando}>
              {verificando ? "Verificando..." : "Verificar assinaturas"}
            </button>
          </div>
          {avisoAutentique && (
            <div style={{ fontSize: 13, color: "#5A7646", background: "#EDF2E8", borderRadius: 8, padding: "8px 12px", marginBottom: 12 }}>
              {avisoAutentique}
            </div>
          )}

          <div style={{ display: "grid", gap: 10 }}>
            {visiveis.map((a) => {
              const c = contratoDe(a.id);
              const info = statusInfo(c?.status);
              const editando = editId === a.id;
              return (
                <div key={a.id} className="card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14.5 }}>{a.nome}</div>
                      <div style={{ fontSize: 12.5, color: "#A7AAAF", marginTop: 2 }}>
                        {c?.dataAssinatura ? `Assinado em ${formatarData(c.dataAssinatura)}` : "Sem data registrada"}
                        {c?.arquivoNome ? " · arquivo anexado" : ""}
                      </div>
                      {c?.autentiqueId && c.status === "pendente" && (
                        <div style={{ fontSize: 12.5, marginTop: 3, color: c.autentiqueRecusado ? "#A24E6E" : "#87661E" }}>
                          {c.autentiqueRecusado
                            ? "Assinatura recusada na Autentique"
                            : `Enviado à Autentique em ${formatarData(c.autentiqueEnviadoEm)} · aguardando assinatura`}
                          {c.autentiqueSandbox ? " (teste)" : ""}
                          {c.autentiqueLink && !c.autentiqueRecusado && (
                            <> · <a href={c.autentiqueLink} target="_blank" rel="noreferrer" style={{ color: "#5A7646" }}>link de assinatura</a></>
                          )}
                        </div>
                      )}
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span style={{ fontSize: 12.5, fontWeight: 600, background: info.bg, color: info.fg, borderRadius: 20, padding: "5px 12px" }}>
                        {info.label}
                      </span>
                      {!editando && (!c || c.status !== "ativo") && (
                        <button className="btn-text" style={{ color: "#5A7646" }} onClick={() => enviarParaAssinatura(a)} disabled={enviandoId === a.id}>
                          {enviandoId === a.id
                            ? "Enviando..."
                            : c?.autentiqueId && c.status === "pendente"
                              ? "Reenviar contrato"
                              : "Enviar p/ assinatura"}
                        </button>
                      )}
                      {!editando && (
                        <button className="btn-text" style={{ color: "#7A7F86" }} onClick={() => abrirEdicao(a)}>Editar</button>
                      )}
                    </div>
                  </div>

                  {editando && (
                    <div style={{ marginTop: 14, borderTop: "1px solid #E8E8E8", paddingTop: 14 }}>
                      <div className="grid-2" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                        <div>
                          <label>Status</label>
                          <select value={statusForm} onChange={(e) => setStatusForm(e.target.value)}>
                            {STATUS_CONTRATO.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                          </select>
                        </div>
                        <div>
                          <label>Data de assinatura</label>
                          <input type="date" value={dataForm} onChange={(e) => setDataForm(e.target.value)} />
                        </div>
                      </div>

                      <div style={{ marginTop: 12 }}>
                        <label>Contrato assinado (PDF ou foto)</label>
                        {arquivoInfo ? (
                          <div style={{ display: "flex", gap: 10, alignItems: "center", fontSize: 13 }}>
                            <span>{arquivoInfo.nome}</span>
                            <button className="btn-text" style={{ color: "#5A7646" }} onClick={() => verArquivo(a.id)}>Ver</button>
                            <button className="btn-text" style={{ color: "#A24E6E" }} onClick={() => removerArquivo(a.id)}>Remover</button>
                          </div>
                        ) : (
                          <input type="file" accept=".pdf,image/*" onChange={(e) => selecionarArquivo(e, a.id)} disabled={uploading} />
                        )}
                        {uploading && <div style={{ fontSize: 12.5, color: "#A7AAAF", marginTop: 4 }}>Enviando arquivo...</div>}
                        {fileError && <div style={{ fontSize: 12.5, color: "#A24E6E", marginTop: 4 }}>{fileError}</div>}
                      </div>

                      <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
                        <button className="btn-primary" onClick={() => salvar(a.id)}>Salvar</button>
                        <button className="btn-ghost" onClick={() => setEditId(null)}>Cancelar</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function FinanceiroView({ alunas, turmas, pagamentos, despesas, setDespesas, despesasFixas, setDespesasFixas }) {
  const [mesSelecionado, setMesSelecionado] = useState(mesAtualISO());
  const [showFixas, setShowFixas] = useState(false);
  const [novaFixa, setNovaFixa] = useState({ descricao: "", valor: "", diaDoMes: 5, modalidade: "" });
  const [novaDespesa, setNovaDespesa] = useState({ descricao: "", valor: "", data: hojeISO(), modalidade: "" });
  const [showAddDespesa, setShowAddDespesa] = useState(false);

  const [ano, mesStr] = mesSelecionado.split("-");
  const anoNum = Number(ano);
  const mesIndex = Number(mesStr) - 1;

  // pagamentos antigos (gerados antes desta atualização) não têm p.modalidade salvo —
  // nesse caso, deduz pela turma atual da aluna. Pagamentos novos já trazem a modalidade gravada.
  function modalidadeDoPagamento(p) {
    if (p.modalidade) return p.modalidade;
    const a = alunas.find((al) => al.id === p.alunaId);
    const t = a && turmas.find((tu) => tu.id === a.turmaId);
    return t?.modalidade || "PVB";
  }

  const receitasDoMes = pagamentos.filter((p) => p.mes === mesSelecionado && p.status === "pago");
  const totalReceitas = receitasDoMes.reduce((s, p) => s + Number(p.valor || 0), 0);

  const despesasDoMes = despesas.filter((d) => d.data.slice(0, 7) === mesSelecionado);
  const totalDespesas = despesasDoMes.reduce((s, d) => s + Number(d.valor || 0), 0);

  const saldo = totalReceitas - totalDespesas;

  // quebra por escola/modalidade — despesas sem modalidade definida entram como "Geral" (custo compartilhado)
  const GERAL = "Geral";
  const porModalidade = {};
  [...MODALIDADES, GERAL].forEach((m) => { porModalidade[m] = { receitas: 0, despesas: 0 }; });
  receitasDoMes.forEach((p) => {
    const m = modalidadeDoPagamento(p);
    if (!porModalidade[m]) porModalidade[m] = { receitas: 0, despesas: 0 };
    porModalidade[m].receitas += Number(p.valor || 0);
  });
  despesasDoMes.forEach((d) => {
    const m = d.modalidade || GERAL;
    if (!porModalidade[m]) porModalidade[m] = { receitas: 0, despesas: 0 };
    porModalidade[m].despesas += Number(d.valor || 0);
  });

  function addFixa() {
    if (!novaFixa.descricao.trim() || !novaFixa.valor) return;
    setDespesasFixas([...despesasFixas, { id: uid(), descricao: novaFixa.descricao, valor: Number(novaFixa.valor), diaDoMes: Number(novaFixa.diaDoMes), modalidade: novaFixa.modalidade }]);
    setNovaFixa({ descricao: "", valor: "", diaDoMes: 5, modalidade: "" });
  }

  function removerFixa(id) {
    setDespesasFixas(despesasFixas.filter((f) => f.id !== id));
  }

  function gerarDespesasFixas() {
    const jaGeradas = new Set(despesasDoMes.filter((d) => d.origemFixaId).map((d) => d.origemFixaId));
    const novas = [];
    despesasFixas.forEach((f) => {
      if (jaGeradas.has(f.id)) return;
      const dia = Math.min(f.diaDoMes || 5, diasNoMes(anoNum, mesIndex));
      novas.push({
        id: uid(),
        descricao: f.descricao,
        valor: f.valor,
        data: `${ano}-${mesStr}-${String(dia).padStart(2, "0")}`,
        origemFixaId: f.id,
        modalidade: f.modalidade || "",
      });
    });
    if (novas.length > 0) setDespesas([...despesas, ...novas]);
  }

  function addDespesaManual() {
    if (!novaDespesa.descricao.trim() || !novaDespesa.valor || !novaDespesa.data) return;
    setDespesas([...despesas, { id: uid(), descricao: novaDespesa.descricao, valor: Number(novaDespesa.valor), data: novaDespesa.data, modalidade: novaDespesa.modalidade }]);
    setNovaDespesa({ descricao: "", valor: "", data: hojeISO(), modalidade: "" });
    setShowAddDespesa(false);
  }

  function removerDespesa(id) {
    setDespesas(despesas.filter((d) => d.id !== id));
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 10 }}>
        <h2 className="display" style={{ fontSize: 18, margin: 0 }}>Financeiro</h2>
        <input type="month" value={mesSelecionado} onChange={(e) => setMesSelecionado(e.target.value)} style={{ maxWidth: 170 }} />
      </div>

      {/* Resumo / saldo geral */}
      <div className="card" style={{ marginBottom: 20, display: "flex", gap: 24, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 12, color: "#A7AAAF" }}>Receitas ({NOMES_MES[mesIndex]})</div>
          <div style={{ fontSize: 20, fontWeight: 700, color: "#5A7646" }}>R$ {totalReceitas.toFixed(2)}</div>
        </div>
        <div>
          <div style={{ fontSize: 12, color: "#A7AAAF" }}>Despesas ({NOMES_MES[mesIndex]})</div>
          <div style={{ fontSize: 20, fontWeight: 700, color: "#A24E6E" }}>R$ {totalDespesas.toFixed(2)}</div>
        </div>
        <div>
          <div style={{ fontSize: 12, color: "#A7AAAF" }}>Saldo</div>
          <div className="display" style={{ fontSize: 22, fontWeight: 700, color: saldo >= 0 ? "#5A7646" : "#A24E6E" }}>
            R$ {saldo.toFixed(2)} {saldo >= 0 ? "· lucro" : "· prejuízo"}
          </div>
        </div>
      </div>

      {/* Resumo por escola/modalidade */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ fontWeight: 600, fontSize: 14.5, marginBottom: 8 }}>Por escola ({NOMES_MES[mesIndex]})</div>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          {[...MODALIDADES, GERAL].map((m) => {
            const dados = porModalidade[m] || { receitas: 0, despesas: 0 };
            const saldoM = dados.receitas - dados.despesas;
            if (dados.receitas === 0 && dados.despesas === 0) return null;
            return (
              <div key={m} className="card" style={{ minWidth: 180, flex: "1 1 180px" }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, marginBottom: 8, color: m === GERAL ? "#7A7F86" : "#5A7646" }}>
                  {m === GERAL ? "Geral / compartilhado" : m}
                </div>
                <div style={{ fontSize: 12.5, color: "#A7AAAF" }}>Receitas</div>
                <div style={{ fontSize: 15, fontWeight: 600, color: "#5A7646", marginBottom: 6 }}>R$ {dados.receitas.toFixed(2)}</div>
                <div style={{ fontSize: 12.5, color: "#A7AAAF" }}>Despesas</div>
                <div style={{ fontSize: 15, fontWeight: 600, color: "#A24E6E", marginBottom: 6 }}>R$ {dados.despesas.toFixed(2)}</div>
                <div style={{ fontSize: 12.5, color: "#A7AAAF" }}>Saldo</div>
                <div style={{ fontSize: 15, fontWeight: 700, color: saldoM >= 0 ? "#5A7646" : "#A24E6E" }}>R$ {saldoM.toFixed(2)}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Receitas */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ fontWeight: 600, fontSize: 14.5, marginBottom: 8 }}>Receitas (mensalidades pagas)</div>
        {receitasDoMes.length === 0 ? (
          <p style={{ fontSize: 13, color: "#A7AAAF" }}>Nenhuma mensalidade paga em {NOMES_MES[mesIndex]}/{ano} ainda.</p>
        ) : (
          <div style={{ display: "grid", gap: 6 }}>
            {receitasDoMes.map((p) => {
              const a = alunas.find((al) => al.id === p.alunaId);
              return (
                <div key={p.id} style={{ display: "flex", justifyContent: "space-between", fontSize: 13.5, padding: "6px 2px", borderBottom: "1px solid #EFEFE4" }}>
                  <span>{a ? a.nome : "Aluna removida"} <span style={{ color: "#A7AAAF", fontSize: 12 }}>· {modalidadeDoPagamento(p)}</span></span>
                  <span style={{ color: "#5A7646", fontWeight: 600 }}>R$ {Number(p.valor).toFixed(2)}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Despesas fixas config */}
      <div style={{ marginBottom: 12 }}>
        <button className="btn-ghost" onClick={() => setShowFixas(!showFixas)}>
          {showFixas ? "Fechar despesas fixas" : "Gerenciar despesas fixas"}
        </button>
      </div>

      {showFixas && (
        <div className="card" style={{ marginBottom: 20 }}>
          {despesasFixas.length > 0 && (
            <div style={{ display: "grid", gap: 6, marginBottom: 14 }}>
              {despesasFixas.map((f) => (
                <div key={f.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 13.5 }}>
                  <span>{f.descricao} · R$ {Number(f.valor).toFixed(2)} · todo dia {f.diaDoMes} <span style={{ color: "#A7AAAF", fontSize: 12 }}>· {f.modalidade || "Geral"}</span></span>
                  <button className="btn-text" style={{ color: "#A24E6E" }} onClick={() => removerFixa(f.id)}>Remover</button>
                </div>
              ))}
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "1.4fr 0.8fr 0.6fr", gap: 8 }}>
            <input placeholder="Descrição (ex.: Aluguel)" value={novaFixa.descricao} onChange={(e) => setNovaFixa({ ...novaFixa, descricao: e.target.value })} />
            <input type="number" step="0.01" placeholder="Valor" value={novaFixa.valor} onChange={(e) => setNovaFixa({ ...novaFixa, valor: e.target.value })} />
            <input type="number" min="1" max="28" placeholder="Dia" value={novaFixa.diaDoMes} onChange={(e) => setNovaFixa({ ...novaFixa, diaDoMes: e.target.value })} />
          </div>
          <div style={{ marginTop: 8, maxWidth: 220 }}>
            <label style={{ fontSize: 12.5 }}>Escola (opcional — deixe em branco se for custo compartilhado)</label>
            <select value={novaFixa.modalidade} onChange={(e) => setNovaFixa({ ...novaFixa, modalidade: e.target.value })}>
              <option value="">Geral / compartilhado</option>
              {MODALIDADES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <button className="btn-primary" style={{ marginTop: 10 }} onClick={addFixa}>+ Adicionar despesa fixa</button>
        </div>
      )}

      {/* Despesas do mês */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <div style={{ fontWeight: 600, fontSize: 14.5 }}>Despesas de {NOMES_MES[mesIndex]}</div>
        <div style={{ display: "flex", gap: 8 }}>
          {despesasFixas.length > 0 && (
            <button className="btn-ghost" onClick={gerarDespesasFixas}>Gerar despesas fixas do mês</button>
          )}
          <button className="btn-primary" onClick={() => setShowAddDespesa(!showAddDespesa)}>+ Nova despesa</button>
        </div>
      </div>

      {showAddDespesa && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1.4fr 0.8fr 0.8fr", gap: 8 }}>
            <input placeholder="Descrição" value={novaDespesa.descricao} onChange={(e) => setNovaDespesa({ ...novaDespesa, descricao: e.target.value })} />
            <input type="number" step="0.01" placeholder="Valor" value={novaDespesa.valor} onChange={(e) => setNovaDespesa({ ...novaDespesa, valor: e.target.value })} />
            <input type="date" value={novaDespesa.data} onChange={(e) => setNovaDespesa({ ...novaDespesa, data: e.target.value })} />
          </div>
          <div style={{ marginTop: 8, maxWidth: 220 }}>
            <label style={{ fontSize: 12.5 }}>Escola (opcional — deixe em branco se for custo compartilhado)</label>
            <select value={novaDespesa.modalidade} onChange={(e) => setNovaDespesa({ ...novaDespesa, modalidade: e.target.value })}>
              <option value="">Geral / compartilhado</option>
              {MODALIDADES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </div>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button className="btn-primary" onClick={addDespesaManual}>Adicionar</button>
            <button className="btn-ghost" onClick={() => setShowAddDespesa(false)}>Cancelar</button>
          </div>
        </div>
      )}

      {despesasDoMes.length === 0 ? (
        <EmptyState text={`Nenhuma despesa lançada em ${NOMES_MES[mesIndex]}/${ano} ainda.`} />
      ) : (
        <div style={{ display: "grid", gap: 8 }}>
          {despesasDoMes.sort((a, b) => (a.data < b.data ? 1 : -1)).map((d) => (
            <div key={d.id} className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 16px" }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{d.descricao}</div>
                <div style={{ fontSize: 12, color: "#A7AAAF" }}>{formatarData(d.data)}{d.origemFixaId ? " · fixa" : ""} · {d.modalidade || "Geral"}</div>
              </div>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <span style={{ fontWeight: 600, color: "#A24E6E" }}>R$ {Number(d.valor).toFixed(2)}</span>
                <button className="btn-text" style={{ color: "#A7AAAF" }} onClick={() => removerDespesa(d.id)}>Remover</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function EmptyState({ text }) {
  return (
    <div style={{ border: "1px dashed #E8E8E8", borderRadius: 10, padding: "40px 20px", textAlign: "center" }}>
      <p style={{ color: "#A7AAAF", fontSize: 14, margin: 0 }}>{text}</p>
    </div>
  );
}
