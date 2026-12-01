#include "server/admin_service.h"

#include "common/logger.h"

namespace ledger::server {

pb::Envelope AdminService::handle(const pb::Envelope& req) {
  pb::Envelope resp;
  auto ok = [&resp] { resp.mutable_admin_resp()->set_ok(true); };

  switch (req.msg_case()) {
    case pb::Envelope::kGetStatus:
      *resp.mutable_status_resp() = hooks_.status();
      break;
    case pb::Envelope::kProposeReq: {
      auto* pr = resp.mutable_propose_resp();
      auto r = raft_.propose(req.propose_req().data());
      if (!r) {
        pr->set_error("not leader");
        pr->set_leader_hint(raft_.leader());
        break;
      }
      pr->set_accepted(true);
      pr->set_index(r->index);
      pr->set_term(r->term);
      break;
    }
    case pb::Envelope::kBlockPeer:
      if (!known_peer(req.block_peer().peer_id())) {
        resp.mutable_admin_resp()->set_error("unknown peer");
        break;
      }
      faults_.block(req.block_peer().peer_id());
      log_info("fault_block", {{"peer", req.block_peer().peer_id()}});
      ok();
      break;
    case pb::Envelope::kUnblockPeer:
      faults_.unblock(req.unblock_peer().peer_id());
      log_info("fault_unblock", {{"peer", req.unblock_peer().peer_id()}});
      ok();
      break;
    case pb::Envelope::kTakeSnapshot:
      hooks_.snapshot_now();  // the reply means: it's on disk
      ok();
      break;
    case pb::Envelope::kUnblockAll:
      faults_.unblock_all();
      log_info("fault_unblock_all");
      ok();
      break;
    default:
      resp.mutable_admin_resp()->set_error("unsupported request");
  }
  return resp;
}

}  // namespace ledger::server
