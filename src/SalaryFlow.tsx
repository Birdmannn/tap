export default function SalaryFlow() {
  return <div className="salary-flow">
    <svg viewBox="0 0 400 114" role="img" aria-label="One payment set aside in Tap becomes small, regular paydays.">
      <g className="salary-flow-labels" aria-hidden="true">
        <text x="24" y="17">one payment</text>
        <text x="245" y="17">regular paydays</text>
        <text x="190" y="104" textAnchor="middle">set aside</text>
      </g>
      <g className="salary-flow-track" aria-hidden="true">
        <path d="M24 52H162M218 52H376" />
        <rect x="162" y="24" width="56" height="56" rx="18" />
      </g>
      <image href="/brand/tap-black.png" x="169" y="31" width="42" height="42" aria-hidden="true" />
      <g className="salary-flow-money" aria-hidden="true">
        <circle className="flow-deposit" cx="44" cy="52" r="7" />
        <circle className="flow-payout flow-payout-one" cx="264" cy="52" r="3" />
        <circle className="flow-payout flow-payout-two" cx="310" cy="52" r="3" />
        <circle className="flow-payout flow-payout-three" cx="356" cy="52" r="3" />
      </g>
    </svg>
  </div>
}
