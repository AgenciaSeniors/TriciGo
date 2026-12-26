/**
 * A code and a partner place at the destination do not add up: the server takes one of them, the
 * place's only when it is larger (00559). The price, what it is made of, the line above the button
 * and what goes with the ride all follow this answer.
 */
export function partnerDiscountWins(codeCup: number, partnerCup: number): boolean {
  return partnerCup > codeCup;
}
