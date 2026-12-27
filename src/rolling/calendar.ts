// Independent import guard for US equity sessions. Python chooses a completed close and
// checks the quote source. This also protects archives opened without the local service.
const day = 86_400_000
const weekday = (d:number) => new Date(d).getUTCDay()
const nth = (first:number, dow:number, n:number) =>
  first + ((dow-weekday(first)+7)%7+(n-1)*7)*day
const observed = (date:number) => date + (weekday(date)===6?-1:weekday(date)===0?1:0)*day

function goodFriday(year:number) {
  const floor=Math.floor
  const a=year%19, b=floor(year/100), c=year%100
  const h=(19*a+b-floor(b/4)-floor((b-floor((b+8)/25)+1)/3)+15)%30
  const l=(32+2*(b%4)+2*floor(c/4)-h-c%4)%7
  const m=floor((a+11*h+22*l)/451)
  const d=h+l-7*m+114
  return Date.UTC(year,floor(d/31)-1,d%31+1)-2*day
}

export function sessionTime(date:string) {
  const current=Date.parse(date)
  const year=new Date(current).getUTCFullYear()
  const at=(month:number,d=1)=>Date.UTC(year,month-1,d)
  const thanksgiving=nth(at(11),4,4)
  const closed=[weekday(at(1))===0?at(1,2):at(1),nth(at(1),1,3),nth(at(2),1,3),
    goodFriday(year),nth(at(5,25),1,1),observed(at(6,19)),observed(at(7,4)),
    nth(at(9),1,1),thanksgiving,observed(at(12,25)),Date.UTC(2025,0,9)]
  if(!Number.isFinite(current)||[0,6].includes(weekday(current))||closed.includes(current)) return null
  return [at(7,3),thanksgiving+day,at(12,24)].includes(current)?'13:00':'16:00'
}
