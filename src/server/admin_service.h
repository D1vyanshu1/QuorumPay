#pragma once

#include <functional>

#include "common/config.h"
#include "common/types.h"
#include "envelope.pb.h"
#include "net/fault_filter.h"
#include "raft/raft_core.h"

namespace ledger::server {

// The admin commands on a node's client port, used by ledger-admin and the
// fault-injection harness (tools/cluster.py, chaos.py, the demos):
//
//   status        a snapshot of the node's Raft + ledger + peer-link state
//   propose       append opaque bytes to the Raft log (test hook)
//   block N       FaultFilter drops all traffic to and from peer N
//   unblock N     ...lets it through again
//   unblock-all   clears every block
//   snapshot      snapshot the ledger now (the reply means: it is on disk)
//
// Like ClientService it does no I/O of its own: it answers one request and
// returns the reply. Anything that needs the rest of the node (building the
// status, writing a snapshot) is passed in as a callback, so this class only
// depends on Raft, the fault filter and the config, not on Node.
//
// These commands are unauthenticated test hooks; see docs/design.md.
class AdminService {
 public:
  struct Hooks {
    std::function<pb::StatusResp()> status;  // builds the StatusResp
    std::function<void()> snapshot_now;      // blocks until the snapshot is durable
  };

  AdminService(NodeId self, const ClusterConfig& config, raft::RaftCore& raft,
               net::FaultFilter& faults, Hooks hooks)
      : self_(self), config_(config), raft_(raft), faults_(faults), hooks_(std::move(hooks)) {}

  // The reply to `req`. Unknown request types get an AdminResp with an error.
  pb::Envelope handle(const pb::Envelope& req);

 private:
  bool known_peer(NodeId id) const { return id != self_ && config_.find(id) != nullptr; }

  NodeId self_;
  const ClusterConfig& config_;
  raft::RaftCore& raft_;
  net::FaultFilter& faults_;
  Hooks hooks_;
};

}  // namespace ledger::server
