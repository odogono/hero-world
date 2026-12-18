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
      ecs(:odgn_ecs_sqlite),
      ecs(:odgn_ecs_talk),
      {:north_talk,
       github: "odogono/odgn-talk",
       sparse: "impl/elixir",
       ref: "4c4d32e0f3416ca8902a517ab6458123061ec41f"},
      {:telemetry, "~> 1.2"}
    ]
  end

  # The ECS libraries, as odgn-ecs releases them: the core and SQLite backend
  # from Hex, the adapter from the release tag, until NorthTalk is on Hex.
  # While `bun tools/ecs/override.ts enable` has linked an odgn-ecs checkout
  # at .odgn-ecs/elixir, that checkout's instead, overriding the libraries'
  # own declarations of each other (docs/agents/ecs-candidate.md).
  @ecs_version "0.4.0"
  @ecs_git "https://github.com/odogono/odgn-ecs.git"

  defp ecs(app) do
    candidate = Path.expand("../../.odgn-ecs/elixir", __DIR__)

    cond do
      File.dir?(candidate) ->
        {app, path: Path.join(candidate, Atom.to_string(app)), override: true}

      app in [:odgn_ecs, :odgn_ecs_sqlite] ->
        {app, "~> #{@ecs_version}"}

      true ->
        {app, git: @ecs_git, tag: "v#{@ecs_version}", subdir: "impl/elixir/#{app}"}
    end
  end
end
