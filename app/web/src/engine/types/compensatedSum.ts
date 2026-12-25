import { roundAgainst } from "./parseNumber";

/** Neumaier 法。加算で失われた下位桁を別に蓄え、合計を取り出すときに一度だけ加える。 */
export class CompensatedSum {
  private sum = 0;
  private correction = 0;
  private smallest = Infinity;

  add(value: number): void {
    const sum = this.sum;
    const next = sum + value;
    const magnitude = Math.abs(value);
    // 絶対値の大きい項を先に引く。途中で符号が変わるときも小さい項を回収できる。
    this.correction += Math.abs(sum) >= magnitude ? (sum - next) + value : (value - next) + sum;
    this.sum = next;
    if (magnitude > 0 && magnitude < this.smallest) this.smallest = magnitude;
  }

  total(): number {
    // 最大の項に合わせると、1e12 + 0.0001 - 1e12 の 0.0001 まで消える。
    const total = this.sum + this.correction;
    return Math.abs(total) < this.smallest ? roundAgainst(total, this.smallest) : total;
  }
}
