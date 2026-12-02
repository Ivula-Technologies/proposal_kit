import { redirect } from "next/navigation";

import { builtInTemplate } from "@/lib/templates";
import { StartFromTemplate } from "./StartFromTemplate";

// Landing spot after "Use this template" on a public template page: the
// person has just signed in, so make the proposal and open the editor.
export default async function StartPage(props: { params: Promise<{ template: string }> }) {
  const { template } = await props.params;
  if (!builtInTemplate(template)) redirect("/dashboard");
  return <StartFromTemplate template={template} />;
}
