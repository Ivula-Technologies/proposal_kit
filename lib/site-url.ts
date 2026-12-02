// The public address, for links that search engines and emails read.
export function siteUrl() {
  return (process.env.NEXT_PUBLIC_APP_URL || "https://proposalkit.ivulatechnologies.com").replace(/\/$/, "");
}
