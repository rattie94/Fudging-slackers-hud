(module
  (import "env" "memory" (memory 1))
  (import "fs_host_v1" "telemetry_read" (func $telemetry_read (param i32 i32) (result i32)))

  ;; Reads permitted telemetry JSON into linear memory [0..4096) and returns byte count (or negative error code)
  (func (export "fs_compute") (param $in_ptr i32) (param $in_len i32) (result i32)
    (call $telemetry_read (i32.const 0) (i32.const 4096))
  )
)
