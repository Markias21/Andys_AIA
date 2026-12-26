/**
 * 접속 정보. 아래 키는 공개하도록 만들어진 값이라 화면의 코드에 그대로 담긴다.
 * 데이터는 Supabase 의 RLS 정책(supabase/schema.sql)이 지킨다. 비밀 키(sb_secret_)는 여기에 두지 않는다.
 */
export const SUPABASE_URL = "https://qcxwvpcbgxensxnxaqkk.supabase.co";
export const SUPABASE_KEY = "sb_publishable_SA_RbfN_NSgOQlpxjWeQjg_v9Ss56RI";

/** PC 에서 실행한 프로그램이 보낸 화면인지. 아니면 휴대폰에서 보는 GitHub Pages 의 화면이다. */
export const isLocal = ["127.0.0.1", "localhost"].includes(location.hostname);
