import {useState} from "react";
import {Navigate,useSearchParams} from "react-router-dom";
import {useAuth} from "../context/AuthContext";
import {requestPasswordReset} from "../services/authService";
import "../components/auth/auth-screen.css";

export default function SignIn(){
  const {session,signIn}=useAuth();
  const [params]=useSearchParams();
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const requested=params.get("next");
  const next=requested?.startsWith("/")&&!requested.startsWith("//")?requested:"/";
  if(session)return <Navigate to={next} replace/>;
  const submit=async()=>{
    setBusy(true);setMessage("");
    try{await signIn(email,password)}
    catch(error){setMessage(error instanceof Error?error.message:"Sign-in failed.")}
    finally{setBusy(false)}
  };
  return <main className="auth-screen"><section className="auth-card">
    <h1>Sign in</h1>
    <p>Access your organization’s property workspace.</p>
    <form className="auth-form" onSubmit={event=>{event.preventDefault();void submit()}}>
      <label className="auth-field">Email<input type="email" autoComplete="username" required value={email} onChange={event=>setEmail(event.target.value)}/></label>
      <label className="auth-field">Password<input type="password" autoComplete="current-password" required value={password} onChange={event=>setPassword(event.target.value)}/></label>
      <button disabled={busy||!email||!password}>{busy?"Signing in…":"Sign in"}</button>
      <button type="button" className="auth-secondary" disabled={!email} onClick={()=>void requestPasswordReset(email).then(()=>setMessage("Password reset instructions requested."),error=>setMessage(error.message))}>Reset password</button>
    </form>
    {message&&<p role="status">{message}</p>}
  </section></main>;
}
