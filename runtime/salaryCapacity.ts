// Largest principal whose principal + floor(0.1% fee) fits the budget.
// The common budget*1000/1001 approximation unnecessarily strands shannons.
export function salaryCapacity(budget:bigint) {
  return budget>0n?(budget*1000n+999n)/1001n:0n
}
