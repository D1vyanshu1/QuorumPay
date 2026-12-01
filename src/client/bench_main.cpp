// ledger-bench: closed-loop load generator for the benchmarks (tools/bench.py).
//
//   ledger-bench --clients 16 --duration 10 --warmup 2 --prefix bench --sink sink
//                [--config C] [--genesis G] [--keys-dir K] [--trace FILE]
//
// N client threads. Client i owns account <prefix>NN (created and funded
// beforehand by bench.py) and sends transfers of 1 unit to <sink> as fast as
// the cluster answers: send one, wait for the commit reply, send the next
// (a "closed loop", so concurrency = number of clients). Nonces are tracked
// locally (one read at the start) instead of one read per transfer, so a
// measured latency is the cost of ONE commit and nothing else.
//
// Prints one JSON line: throughput and latency percentiles of the measured
// window (after --warmup seconds). --trace writes "end_unix_ms latency_us ok"
// for every request, which bench.py uses to see when commits resume after a
// leader is killed.

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <exception>
#include <fstream>
#include <iostream>
#include <mutex>
#include <nlohmann/json.hpp>
#include <string>
#include <thread>
#include <vector>

#include "client/client_lib.h"
#include "client/keystore.h"
#include "common/config.h"
#include "common/status.h"
#include "ledger/transaction.h"

namespace {

using Clock = std::chrono::steady_clock;
using ledger::TxStatus;
using ledger::client::ClusterClient;
using ledger::client::KeyStore;
using ledger::ledger::Transaction;
using ledger::ledger::TxType;
namespace pb = ledger::pb;

struct Options {
  std::string config = "config/cluster.json";
  std::string genesis = "config/genesis.json";
  std::string keys_dir = KeyStore::default_dir();
  std::string prefix = "bench";
  std::string sink = "sink";
  std::string trace;
  int clients = 1;
  double duration = 10;
  double warmup = 2;
  uint64_t timeout_ms = 10000;
};

struct Sample {
  int64_t end_unix_ms;
  int64_t latency_us;
  bool ok;
};

int usage() {
  std::cerr << "usage: ledger-bench --clients N --duration S [--warmup S] [--prefix P] [--sink NAME]\n"
               "                    [--config C] [--genesis G] [--keys-dir K] [--trace FILE]\n";
  return 2;
}

bool parse_args(int argc, char** argv, Options* o) {
  for (int i = 1; i < argc; ++i) {
    std::string a = argv[i];
    auto val = [&](std::string* out) {
      if (i + 1 >= argc) return false;
      *out = argv[++i];
      return true;
    };
    std::string v;
    try {
      if (a == "--config") { if (!val(&o->config)) return false; }
      else if (a == "--genesis") { if (!val(&o->genesis)) return false; }
      else if (a == "--keys-dir") { if (!val(&o->keys_dir)) return false; }
      else if (a == "--prefix") { if (!val(&o->prefix)) return false; }
      else if (a == "--sink") { if (!val(&o->sink)) return false; }
      else if (a == "--trace") { if (!val(&o->trace)) return false; }
      else if (a == "--clients") { if (!val(&v)) return false; o->clients = std::stoi(v); }
      else if (a == "--duration") { if (!val(&v)) return false; o->duration = std::stod(v); }
      else if (a == "--warmup") { if (!val(&v)) return false; o->warmup = std::stod(v); }
      else if (a == "--timeout") { if (!val(&v)) return false; o->timeout_ms = std::stoull(v); }
      else return false;
    } catch (const std::exception&) {
      return false;
    }
  }
  return o->clients > 0 && o->duration > 0;
}

std::string account_name(const std::string& prefix, int i) {
  char buf[16];
  std::snprintf(buf, sizeof buf, "%02d", i);
  return prefix + buf;
}

// Linearizable read of the sender's next nonce.
uint64_t read_nonce(ClusterClient& c, const std::string& name) {
  pb::Envelope req;
  req.mutable_get_account()->set_name(name);
  req.mutable_get_account()->set_stale(false);
  pb::Envelope resp = c.call(req);
  if (!resp.has_account_resp() || !resp.account_resp().found()) {
    throw std::runtime_error("no account " + name);
  }
  return resp.account_resp().next_nonce();
}

double percentile(const std::vector<int64_t>& sorted, double p) {
  if (sorted.empty()) return 0;
  size_t idx = static_cast<size_t>(p * static_cast<double>(sorted.size() - 1) + 0.5);
  return static_cast<double>(sorted[idx]) / 1000.0;  // us -> ms
}

}  // namespace

int main(int argc, char** argv) {
  Options o;
  if (!parse_args(argc, argv, &o)) return usage();

  try {
    const ledger::ClusterConfig config = ledger::ClusterConfig::load_file(o.config);
    const std::string chain_id = ledger::Genesis::load_file(o.genesis).chain_id;
    KeyStore keys(o.keys_dir);

    std::mutex mu;
    std::vector<std::vector<Sample>> per_client(static_cast<size_t>(o.clients));
    std::atomic<bool> stop{false};
    std::atomic<int> failed_setup{0};

    const auto t0 = Clock::now();
    const auto warm_end = t0 + std::chrono::milliseconds(static_cast<int64_t>(o.warmup * 1000));
    const auto end = warm_end + std::chrono::milliseconds(static_cast<int64_t>(o.duration * 1000));

    auto worker = [&](int idx) {
      auto& samples = per_client[static_cast<size_t>(idx)];
      try {
        const std::string from = account_name(o.prefix, idx);
        const auto kp = keys.load(from);
        ClusterClient client(config, ledger::kNoNode, o.timeout_ms);
        uint64_t nonce = read_nonce(client, from);
        while (!stop.load(std::memory_order_relaxed)) {
          Transaction t;
          t.type = TxType::kTransfer;
          t.chain_id = chain_id;
          t.sender = from;
          t.receiver = o.sink;
          t.amount = 1;
          t.nonce = nonce;
          t.sign(kp);
          pb::Envelope req;
          *req.mutable_submit_tx()->mutable_tx() = t.to_proto();

          const auto s = Clock::now();
          bool ok = false;
          try {
            pb::Envelope resp = client.call(req);
            ok = resp.has_submit_tx_resp() && resp.submit_tx_resp().code() == pb::RESP_OK &&
                 static_cast<TxStatus>(resp.submit_tx_resp().tx_status()) == TxStatus::kOk;
          } catch (const ledger::client::TimeoutError&) {
            ok = false;
          }
          const auto e = Clock::now();
          const int64_t unix_ms = std::chrono::duration_cast<std::chrono::milliseconds>(
                                      std::chrono::system_clock::now().time_since_epoch())
                                      .count();
          if (ok) {
            ++nonce;
          } else {
            // Unknown outcome: ask the ledger what the next nonce is.
            try { nonce = read_nonce(client, from); } catch (const std::exception&) {}
          }
          samples.push_back(
              {unix_ms, std::chrono::duration_cast<std::chrono::microseconds>(e - s).count(), ok});
          // Remember when this sample started so the warm-up can be cut off.
          if (s < warm_end) samples.back().latency_us = -samples.back().latency_us - 1;
        }
      } catch (const std::exception& e) {
        std::lock_guard<std::mutex> lk(mu);
        std::cerr << "client " << idx << ": " << e.what() << "\n";
        ++failed_setup;
      }
    };

    std::vector<std::thread> threads;
    for (int i = 0; i < o.clients; ++i) threads.emplace_back(worker, i);
    std::this_thread::sleep_until(end);
    stop = true;
    for (auto& t : threads) t.join();
    if (failed_setup > 0) return 1;

    // Latency of warm-up samples was stored negated (see above); split them.
    std::vector<int64_t> lat;
    uint64_t errors = 0;
    std::ofstream trace;
    if (!o.trace.empty()) trace.open(o.trace);
    for (auto& v : per_client) {
      for (const auto& s : v) {
        const bool warm = s.latency_us < 0;
        const int64_t l = warm ? -(s.latency_us + 1) : s.latency_us;
        if (trace) trace << s.end_unix_ms << " " << l << " " << (s.ok ? 1 : 0) << "\n";
        if (warm) continue;
        if (s.ok) lat.push_back(l); else ++errors;
      }
    }
    std::sort(lat.begin(), lat.end());
    double mean = 0;
    for (auto l : lat) mean += static_cast<double>(l);
    if (!lat.empty()) mean /= static_cast<double>(lat.size()) * 1000.0;

    nlohmann::json out = {{"clients", o.clients},
                          {"duration_s", o.duration},
                          {"ok", lat.size()},
                          {"errors", errors},
                          {"throughput_tps", static_cast<double>(lat.size()) / o.duration},
                          {"mean_ms", mean},
                          {"p50_ms", percentile(lat, 0.50)},
                          {"p95_ms", percentile(lat, 0.95)},
                          {"p99_ms", percentile(lat, 0.99)},
                          {"max_ms", lat.empty() ? 0.0 : static_cast<double>(lat.back()) / 1000.0}};
    std::cout << out.dump() << "\n";
    return 0;
  } catch (const std::exception& e) {
    std::cerr << "error: " << e.what() << "\n";
    return 1;
  }
}
