import Header from './Header'
import { network, useJoyId } from './wallet'
import HomeGuide from './HomeGuide'
import './App.css'

function App() {
  const wallet = useJoyId()
  return <div className="shell">
    <Header wallet={wallet} />
    <main>
      <div className="heading"><div><h1><img className="heading-logo" src="/brand/tap-black.png" alt="" />Your income, <span className="heading-italic">on your terms.</span></h1><p>Turn contract earnings into a salary you pay yourself.</p></div><span className="badge">CKB {network.toUpperCase()}</span></div>
      <HomeGuide wallet={wallet} />
      <footer><span>Built for the space between contracts.</span><span className="footer-brand"><img src="/brand/tap-black.png" alt="" />Tap · Treasury Allowance Protocol</span></footer>
    </main>
  </div>
}
export default App
