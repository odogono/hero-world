defmodule MuaWorld.MixProject do
  use Mix.Project

  def project do
    [
      app: :mua_world,
      version: "0.1.0",
      elixir: "~> 1.18",
      start_permanent: Mix.env() == :prod,
      deps: deps()
    ]
  end

  def application, do: [extra_applications: [:logger]]

  # NorthTalk's Elixir Host isn't on Hex yet (odogono/odgn-talk#1983), so it
  # is pinned to the commit odgn_ecs_talk uses.
  defp deps do
    [
      ecs(:odgn_ecs),
      ecs(:odgn_edl),
      ecs(:odgn_ecs_talk),
      ecs(:odgn_ecs_engine),
      {:north_talk,
       github: "odogono/odgn-talk",
       sparse: "impl/elixir",
       ref: "5bae9a9938925d7609476726b4cc8b5acd33277e"},
      {:telemetry, "~> 1.2"}
    ]
  end

  # The ECS libraries: Hero World's own copies, or, while
  # `bun tools/ecs/override.ts enable` has linked an odgn-ecs checkout at
  # .odgn-ecs/elixir, that checkout's. They override the libraries' own
  # declarations of each other, which name their releases
  # (docs/agents/ecs-candidate.md).
  defp ecs(app) do
    candidate = Path.expand("../../.odgn-ecs/elixir", __DIR__)

    if File.dir?(candidate),
      do: {app, path: Path.join(candidate, Atom.to_string(app)), override: true},
      else: {app, path: "../#{app}"}
  end
end
