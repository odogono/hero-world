defmodule MuaWorldTest do
  use ExUnit.Case, async: true

  @edl Path.expand("fixtures/chapel/main.edl", __DIR__)

  setup %{tmp_dir: dir} do
    {:ok, path: Path.join(dir, "world.db")}
  end

  defp start(path, opts \\ []) do
    {:ok, world} =
      MuaWorld.start([path: path, edl: @edl, tick: :manual, starting_room: "chapel"] ++ opts)

    MuaWorld.Case.stop_on_exit(world)
    world
  end

  # Ada, a Character with an Account of her own, made the first time a test
  # asks for her and entered into the chapel. A World restarted from the same
  # file has her already.
  defp ada(world) do
    case Process.get(:ada) do
      {_account, ada} ->
        ada

      nil ->
        {:ok, account} = MuaWorld.create_account(world)
        {:ok, ada} = MuaWorld.create_character(world, account, "Ada")
        {:ok, _} = MuaWorld.enter(world, account, ada)
        Process.put(:ada, {account, ada})
        ada
    end
  end

  defp location(world, name),
    do: MuaWorld.component(world, MuaWorld.named(world, name), "location")["in"]

  # Stops a World as a crash would, and waits until it is gone.
  defp crash(world) do
    ref = Process.monitor(world)
    Process.exit(world, :kill)
    assert_receive {:DOWN, ^ref, _, _, _}
  end

  defp with_ada(world) do
    ada(world)
    world
  end

  defp cmd(world, text) do
    ada = ada(world)
    {account, ^ada} = Process.get(:ada)
    {:ok, lines} = MuaWorld.command(world, account, ada, text)
    lines
  end

  @moduletag :tmp_dir

  describe "when the World is behind (#139)" do
    test "a command is refused at once while its queue is full, and changes nothing",
         %{path: path} do
      world = with_ada(start(path))
      {account, ada} = Process.get(:ada)
      chapel = MuaWorld.named(world, "chapel")

      :ok = :sys.suspend(world)
      for _ <- 1..5, do: send(world, :ignored)

      assert {:error, :busy} =
               MuaWorld.command(world, account, ada, "take candle", max_queue: 3)

      :ok = :sys.resume(world)
      assert location(world, "candle") == chapel
      assert ["Taken."] = cmd(world, "take candle")
    end

    test "a command that waited past its deadline isn't run", %{path: path} do
      world = with_ada(start(path))
      {account, ada} = Process.get(:ada)

      assert {:error, :busy} = MuaWorld.command(world, account, ada, "take candle", within: -1)
      assert location(world, "candle") == MuaWorld.named(world, "chapel")
    end

    test "other calls still queue and run", %{path: path} do
      world = with_ada(start(path))
      {account, ada} = Process.get(:ada)

      :ok = :sys.suspend(world)
      for _ <- 1..5, do: send(world, :ignored)
      task = Task.async(fn -> MuaWorld.leave(world, account, ada) end)
      :ok = :sys.resume(world)

      assert :ok = Task.await(task)
      assert {:error, :not_in_play} = MuaWorld.command(world, account, ada, "look")
    end
  end

  test "a Script reads an Entity through its Message Path, keeping the Receiver", %{path: path} do
    world = start(path)
    # chapel passes `look`; room answers it with the chapel as `the target`
    assert ["Chapel. Candles flicker. It holds 5 things."] = cmd(world, "look")
  end

  test "a Script changes an Entity and looks up an Element", %{path: path} do
    world = start(path)
    assert ["You pull the lever."] = cmd(world, "pull lever")
    assert MuaWorld.component(world, MuaWorld.named(world, "lever"), "pulled") == %{"yes" => true}
    assert ["There is no rope to pull."] = cmd(world, "pull rope")
  end

  test "a Veto stops an action, and an allowed one goes ahead", %{path: path} do
    world = start(path)
    assert ["It is far too heavy."] = cmd(world, "take statue")
    assert location(world, "statue") == MuaWorld.named(world, "chapel")
    assert ["Taken."] = cmd(world, "take candle")
    assert location(world, "candle") == ada(world)
  end

  test "a Segment that fails leaves no partial change", %{path: path} do
    world = start(path, limits: [fuel_per_run: 5_000])
    assert ["Something went wrong."] = cmd(world, "smash altar")
    assert MuaWorld.component(world, MuaWorld.named(world, "chapel"), "smashed") == nil
  end

  test "output goes to subscribers only after its Step commits", %{path: path} do
    world = start(path)
    ada = ada(world)
    :ok = MuaWorld.subscribe(world, ada)
    cmd(world, "say hello")
    assert_received {:mua, ^ada, "You say, \"hello\""}
    assert_received {:mua, ^ada, "The walls echo: hello."}
  end

  test "a crash before COMMIT loses the change and tells nobody", %{path: path} do
    # Ada is made first, in a World without the fault
    crash(with_ada(start(path)))
    world = start(path, fault: :before_commit)
    ada = ada(world)
    :ok = MuaWorld.subscribe(world, ada)
    catch_exit(cmd(world, "take candle"))
    refute_received {:mua, _, _}

    world = start(path)
    assert location(world, "candle") == MuaWorld.named(world, "chapel")
  end

  test "a crash after COMMIT keeps the change, though its output is lost", %{path: path} do
    # Ada is made first, in a World without the fault
    crash(with_ada(start(path)))
    world = start(path, fault: :after_commit)
    ada = ada(world)
    :ok = MuaWorld.subscribe(world, ada)
    catch_exit(cmd(world, "take candle"))
    refute_received {:mua, _, _}

    world = start(path)
    assert location(world, "candle") == ada(world)
    # The change doesn't repeat: the candle is already taken.
    assert ["You already have that."] = cmd(world, "take candle")
  end

  test "a Script waiting at a restart is abandoned, keeping its committed steps", %{path: path} do
    world = start(path)
    assert ["You begin to pray."] = cmd(world, "pray now")
    crash(world)

    world = start(path)
    ada = ada(world)
    :ok = MuaWorld.subscribe(world, ada)
    assert_received {:mua, ^ada, "The world was restarted, and \"pray now\" was abandoned."}

    MuaWorld.advance(world, 10_000)
    :ok = MuaWorld.tick(world)
    refute_received {:mua, ^ada, "Your prayer is answered."}
  end

  test "a waiting Script finishes in a later Step", %{path: path} do
    world = start(path)
    ada = ada(world)
    :ok = MuaWorld.subscribe(world, ada)
    cmd(world, "pray now")
    MuaWorld.advance(world, 6_000)
    :ok = MuaWorld.tick(world)
    assert_received {:mua, ^ada, "Your prayer is answered."}
  end

  test "timers resume from World time after a restart, without counting downtime", %{path: path} do
    world = start(path)
    assert ["You set the bell swinging."] = cmd(world, "ring bell")
    MuaWorld.advance(world, 1_000)
    :ok = MuaWorld.tick(world)
    crash(world)

    world = start(path)
    ada = ada(world)
    :ok = MuaWorld.subscribe(world, ada)
    :ok = MuaWorld.tick(world)
    refute_received {:mua, ^ada, "The bell chimes."}

    MuaWorld.advance(world, 1_500)
    :ok = MuaWorld.tick(world)
    assert_received {:mua, ^ada, "The bell chimes."}
  end
end
