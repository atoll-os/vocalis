gjs = find_program(gjs_console)
glib_compile_schemas = find_program('glib-compile-schemas')
test_schemas = custom_target(
  'test-schemas',
  input: gschema,
  output: 'gschemas.compiled',
  command: [glib_compile_schemas, '--targetdir', '@OUTDIR@', meson.project_build_root() / 'data'],
  build_by_default: true,
)

test_args = [
  '-m',
  files('run.js'),
  src_res.full_path(),
  data_res.full_path(),
  priel.found() ? 'priel' : '',
]
test_env = {
  'GSETTINGS_BACKEND': 'memory',
  'GSETTINGS_SCHEMA_DIR': meson.current_build_dir(),
  'TZ': 'UTC',
  # Nothing in here records or plays, whatever the computer has
  'PULSE_SERVER': 'unix:/nonexistent',
}

test(
  'units',
  gjs,
  args: test_args + ['units'],
  env: test_env + {
    'XDG_DATA_HOME': meson.current_build_dir() / 'units',
    'XDG_CACHE_HOME': meson.current_build_dir() / 'units-cache',
  },
  depends: [src_res, data_res, test_schemas],
)

xvfb_run = find_program('xvfb-run', required: false)
if xvfb_run.found()
  test(
    'window',
    xvfb_run,
    args: ['-a', gjs] + test_args + ['window'],
    env: test_env + {
      'GDK_BACKEND': 'x11',
      'GSK_RENDERER': 'cairo',
      'GTK_A11Y': 'none',
      'XDG_DATA_HOME': meson.current_build_dir() / 'window',
      'XDG_CACHE_HOME': meson.current_build_dir() / 'window-cache',
    },
    depends: [src_res, data_res, test_schemas],
    timeout: 60,
  )
endif
