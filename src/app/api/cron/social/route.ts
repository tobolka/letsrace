import { withCron } from "@/lib/api/guards";
import { prepareSocial } from "@/lib/admin/social";

export const GET = withCron(async () => Response.json(await prepareSocial()));
export const POST = GET;
